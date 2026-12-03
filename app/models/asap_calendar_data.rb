# Events of the calendar page between two dates (both included)
class AsapCalendarData
  include Rails.application.routes.url_helpers

  LIMIT = 1000
  UNSCHEDULED_LIMIT = 200
  DATE_FIELDS = %w[start_date due_date].freeze

  def initialize(query, from = nil, to = nil)
    @query = query
    @from = from
    @to = to
  end

  def as_json(*)
    issues = find_issues
    {
      events: issues.first(LIMIT).map { |i| issue_event(i) } + versions.map { |v| version_event(v) },
      holidays: AsapHolidays.holidays(@from, @to),
      truncated: issues.size > LIMIT
    }
  end

  def unscheduled
    t = Issue.table_name
    issues = @query.issues(
      include: [:tracker, :priority, :assigned_to],
      conditions: ["#{t}.start_date IS NULL AND #{t}.due_date IS NULL"],
      order: "#{t}.updated_on DESC",
      limit: UNSCHEDULED_LIMIT + 1
    )
    shown = issues.first(UNSCHEDULED_LIMIT).select { |i| !i.closed? && DATE_FIELDS.all? { |f| editable_dates(i).include?(f) } }
    {
      issues: shown.map do |i|
        { id: i.id, subject: i.subject, url: issue_path(i, script_name: Redmine::Utils.relative_url_root),
          lockVersion: i.lock_version, tracker: i.tracker.name, project: i.project.name,
          color: i.tracker.try(:bg_color).presence, assignee: i.assigned_to&.name }.compact
      end,
      truncated: issues.size > UNSCHEDULED_LIMIT
    }
  end

  private

  # The date fields the user may change, following permissions and workflow. The workflow lookup
  # is cached: it only depends on these properties of the issue.
  def editable_dates(issue)
    return [] unless issue.attributes_editable?

    user = User.current
    key = [issue.project_id, issue.tracker_id, issue.status_id, issue.leaf?,
           issue.author_id == user.id, issue.assigned_to_id == user.id]
    (@editable_dates ||= {})[key] ||= DATE_FIELDS & issue.safe_attribute_names(user)
  end

  # Moving changes the dates the issue has; resizing sets both
  def edit_rights(issue)
    editable = editable_dates(issue)
    present = DATE_FIELDS.select { |f| issue.public_send(f) }
    movable = present.all? { |f| editable.include?(f) }
    {
      startEditable: movable,
      durationEditable: movable && DATE_FIELDS.all? { |f| editable.include?(f) },
      lockedReason: (movable ? nil : (issue.dates_derived? ? 'derived' : 'rights')),
      lockVersion: issue.lock_version
    }
  end

  # Every issue overlapping the period. With a single date, the issue is shown on that day.
  def find_issues
    t = Issue.table_name
    @query.issues(
      include: [:tracker, :priority, :assigned_to],
      conditions: ["COALESCE(#{t}.start_date, #{t}.due_date) <= ? AND COALESCE(#{t}.due_date, #{t}.start_date) >= ?", @to, @from],
      order: "#{t}.id",
      limit: LIMIT + 1
    )
  end

  def versions
    @query.versions(conditions: ['effective_date BETWEEN ? AND ?', @from, @to])
  end

  def issue_event(issue)
    first = issue.start_date || issue.due_date
    last = [issue.due_date || issue.start_date, first].max
    {
      id: "issue-#{issue.id}",
      title: "##{issue.id} #{issue.subject}",
      start: first.iso8601,
      end: (last + 1).iso8601, # exclusive
      allDay: true,
      url: issue_path(issue, script_name: Redmine::Utils.relative_url_root),
      color: issue.tracker.try(:bg_color).presence,
      contrastColor: issue.tracker.try(:text_color).presence,
      kind: 'issue',
      closed: issue.closed?,
      late: !issue.closed? && !issue.due_date.nil? && issue.due_date < User.current.today,
      startDate: issue.start_date&.iso8601,
      dueDate: issue.due_date&.iso8601,
      tracker: issue.tracker.name,
      status: issue.status.name,
      priority: issue.priority&.name,
      assignee: issue.assigned_to&.name,
      project: issue.project.name,
      doneRatio: issue.done_ratio
    }.merge(edit_rights(issue)).compact
  end

  def version_event(version)
    {
      id: "version-#{version.id}",
      title: version.name,
      start: version.effective_date.iso8601,
      allDay: true,
      url: version_path(version, script_name: Redmine::Utils.relative_url_root),
      kind: 'version',
      startEditable: false,
      durationEditable: false,
      project: version.project.name
    }
  end
end
