# Bulk-loaded extra info shown on kanban cards (no N+1)
class BoardCardInfo
  def self.for(ids)
    info = Hash.new { |h, k| h[k] = {} }
    return info if ids.blank?

    if defined?(ActsAsTaggableOn::Tagging)
      ActsAsTaggableOn::Tagging.where(taggable_type: 'Issue', taggable_id: ids).joins(:tag)
        .pluck(:taggable_id, ActsAsTaggableOn::Tag.arel_table[:name])
        .each { |id, name| (info[id][:tags] ||= []) << name }
    end

    subs = Issue.visible.where(parent_id: ids)
    total = subs.group(:parent_id).count
    done  = subs.joins(:status).where(issue_statuses: { is_closed: true }).group(:parent_id).count
    total.each { |id, t| info[id][:sub] = "#{done[id].to_i}/#{t}" }

    Journal.where(journalized_type: 'Issue', journalized_id: ids, private_notes: false)
           .where.not(notes: [nil, '']).group(:journalized_id).count
           .each { |id, c| info[id][:comments] = c }

    IssueRelation.joins('INNER JOIN issues bi ON bi.id = issue_relations.issue_from_id INNER JOIN issue_statuses bs ON bs.id = bi.status_id')
                 .where(relation_type: 'blocks', issue_to_id: ids, 'bs.is_closed' => false)
                 .distinct.pluck(:issue_to_id).each { |id| info[id][:blocked] = true }
    info
  end
end
