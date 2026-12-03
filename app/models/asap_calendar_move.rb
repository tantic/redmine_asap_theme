# Changing the dates of an issue from the calendar. Redmine reschedules the following issues and
# the parent tasks by itself, whatever the user's rights on them: the change is first applied in a
# transaction, rolled back when other issues would move and the user has not confirmed it.
class AsapCalendarMove
  MAX_IMPACTED = 500
  UNDO_LIFETIME = 10.minutes

  # status: :moved, :confirm, :conflict, :forbidden or :invalid
  Result = Struct.new(:status, :changes, :errors, :undo, :journal, keyword_init: true)

  def self.verifier
    Rails.application.message_verifier('asap_calendar_undo')
  end

  # dates: {'start_date' => 'YYYY-MM-DD', 'due_date' => '...'}, only the ones to change
  def self.apply(issue, dates, lock_version:, confirmed: false)
    return Result.new(status: :conflict) unless issue.lock_version == lock_version.to_i
    return Result.new(status: :forbidden) unless dates.any? && issue.attributes_editable? && dates.keys.all? { |name| issue.safe_attribute?(name) }

    ids = impacted_ids(issue)
    result = nil
    Issue.transaction(requires_new: true) do
      before = snapshot(ids)
      issue.init_journal(User.current)
      issue.safe_attributes = dates
      journal = issue.current_journal
      unless issue.save
        result = Result.new(status: :invalid, errors: issue.errors.full_messages)
        raise ActiveRecord::Rollback
      end

      after = snapshot(ids)
      changed = ids.select { |id| before[id] && after[id] && before[id].first(2) != after[id].first(2) }
      changes = describe(changed, before, after, issue)
      if !confirmed && changes.any? { |c| !c[:moved] && !c[:parent] }
        result = Result.new(status: :confirm, changes: changes)
        raise ActiveRecord::Rollback
      end

      rows = changed.map { |id| [id, *before[id].first(2).map { |d| d&.iso8601 }, after[id].last] }
      token = verifier.generate({ 'user' => User.current.id, 'issue' => issue.id, 'rows' => rows },
                                expires_in: UNDO_LIFETIME, purpose: :undo)
      result = Result.new(status: :moved, changes: changes, journal: journal, undo: (token if rows.any?))
    end
    result
  rescue ActiveRecord::StaleObjectError
    Result.new(status: :conflict)
  end

  # Puts back every date changed by one move, provided none of these issues was modified since.
  # The following issues are restored even without the right to edit them: the move changed them.
  def self.undo(token)
    data = verifier.verified(token.to_s, purpose: :undo)
    return Result.new(status: :forbidden) unless data && data['user'] == User.current.id

    moved = Issue.visible.find_by(id: data['issue'])
    return Result.new(status: :forbidden) unless moved&.attributes_editable?

    result = Result.new(status: :moved)
    Issue.transaction(requires_new: true) do
      rows = data['rows']
      current = Issue.where(id: rows.map(&:first)).pluck(:id, :lock_version).to_h
      if rows.any? { |id, _, _, version| current[id] != version }
        result = Result.new(status: :conflict)
        raise ActiveRecord::Rollback
      end

      # The moved issue first: saving it reschedules the others, which are then restored in order
      rows.sort_by { |id, *| id == moved.id ? 0 : 1 }.each do |id, start, due, _|
        issue = Issue.find(id)
        next if issue.dates_derived? || [issue.start_date&.iso8601, issue.due_date&.iso8601] == [start, due]

        issue.init_journal(User.current)
        issue.start_date = start
        issue.due_date = due
        next if issue.save

        result = Result.new(status: :invalid, errors: issue.errors.full_messages)
        raise ActiveRecord::Rollback
      end

      restored = snapshot(rows.map(&:first))
      if rows.any? { |id, start, due, _| restored[id].first(2).map { |d| d&.iso8601 } != [start, due] }
        result = Result.new(status: :invalid)
        raise ActiveRecord::Rollback
      end
    end
    result
  rescue ActiveRecord::StaleObjectError
    Result.new(status: :conflict)
  end

  # Issues whose dates may change with this one: followers, their subtasks, and parents
  def self.impacted_ids(issue)
    seen = { issue.id => true }
    queue = [issue]
    while (current = queue.shift) && seen.size < MAX_IMPACTED
      followers = current.relations_from.select { |r| r.relation_type == IssueRelation::TYPE_PRECEDES }.filter_map(&:issue_to)
      related = followers + followers.flat_map { |f| f.descendants.to_a } + current.ancestors.to_a
      related.each do |other|
        next if seen[other.id]

        seen[other.id] = true
        queue << other
      end
    end
    seen.keys
  end

  # id => [start_date, due_date, lock_version]
  def self.snapshot(ids)
    Issue.where(id: ids).pluck(:id, :start_date, :due_date, :lock_version).to_h { |id, *values| [id, values] }
  end

  def self.describe(changed, before, after, moved)
    issues = Issue.where(id: changed).index_by(&:id)
    visible = Issue.visible.where(id: changed).pluck(:id).to_set
    ancestors = moved.ancestors.pluck(:id).to_set
    changed.map do |id|
      change = {
        moved: id == moved.id,
        parent: ancestors.include?(id),
        from: before[id].first(2).map { |d| d&.iso8601 },
        to: after[id].first(2).map { |d| d&.iso8601 }
      }
      # An issue the user cannot see is only counted, never named
      change.merge!(id: id, subject: issues[id].subject) if visible.include?(id)
      change
    end
  end

  private_class_method :impacted_ids, :snapshot, :describe
end
