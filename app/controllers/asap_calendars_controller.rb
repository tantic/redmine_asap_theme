class AsapCalendarsController < ApplicationController
  MAX_DAYS = 62

  before_action :find_calendar_project

  rescue_from Query::StatementInvalid, with: :query_statement_invalid

  helper :queries
  include QueriesHelper

  def events
    from = parse_date(params[:from])
    to = parse_date(params[:to])
    return head(:bad_request) unless from && to && to >= from && to - from <= MAX_DAYS

    retrieve_query
    @query.group_by = nil
    @query.sort_criteria = nil
    return render(json: { errors: @query.errors.full_messages }, status: :unprocessable_entity) unless @query.valid?

    render json: AsapCalendarData.new(@query, from, to)
  end

  # Open issues of the query without any date, which the user may schedule
  def unscheduled
    retrieve_query
    @query.group_by = nil
    @query.sort_criteria = nil
    return render(json: { errors: @query.errors.full_messages }, status: :unprocessable_entity) unless @query.valid?

    render json: AsapCalendarData.new(@query).unscheduled
  end

  # Drag and drop, resize, or drop of an undated issue
  def update_dates
    issue = Issue.visible.find_by(id: params[:id])
    return render_404 unless issue

    dates = params.permit(:start_date, :due_date).to_h
    return head(:bad_request) unless dates.values.all? { |value| parse_date(value) }

    result = AsapCalendarMove.apply(issue, dates, lock_version: params[:lock_version],
                                                  confirmed: params[:confirmed].to_s == 'true')
    if result.status == :moved && result.journal
      call_hook(:controller_issues_edit_after_save, params: params, issue: issue, journal: result.journal)
    end
    render_move(result)
  end

  def undo
    render_move(AsapCalendarMove.undo(params[:token]))
  end

  # Choices of the quick create form: the projects, and the trackers of the selected one
  def new_issue_options
    projects = target_projects.to_a
    return deny_access if projects.empty?

    project = projects.find { |p| p.id == params[:target_id].to_i } ||
              projects.find { |p| p == @project } || projects.first
    render json: {
      project_id: project.id,
      projects: projects.map { |p| { id: p.id, name: p.name, identifier: p.identifier } },
      trackers: Issue.new(project: project).allowed_target_trackers(User.current).map { |t| { id: t.id, name: t.name } }
    }
  end

  # Quick creation from the calendar, with the same rules and hooks as the standard form
  def create_issue
    project = target_projects.find_by(id: params.dig(:issue, :project_id))
    return deny_access unless project

    attributes = params.require(:issue).permit(:tracker_id, :subject, :start_date, :due_date).to_h
    issue = Issue.new(project: project, author: User.current)
    trackers = issue.allowed_target_trackers(User.current)
    issue.tracker = trackers.find { |t| t.id == attributes['tracker_id'].to_i }
    return render_create_errors([l(:error_no_tracker_allowed_for_new_issue_in_project)]) unless issue.tracker

    # A tracker or the workflow may forbid the dates: an issue without any would not be on the calendar
    dates = %w[start_date due_date].select { |name| attributes[name].present? }
    return render_create_errors([l(:error_asap_calendar_dates_not_allowed)]) if dates.any? && dates.none? { |name| issue.safe_attribute?(name) }

    issue.safe_attributes = attributes.except('tracker_id')
    call_hook(:controller_issues_new_before_save, params: params, issue: issue)
    return render_create_errors(issue.errors.full_messages) unless issue.save

    call_hook(:controller_issues_new_after_save, params: params, issue: issue)
    render json: { id: issue.id, url: issue_path(issue) }, status: :created
  end

  private

  def render_move(result)
    case result.status
    when :moved
      render json: { changes: result.changes, undo: result.undo }
    when :confirm
      render json: { confirm: true, changes: result.changes }
    when :conflict
      render json: { conflict: true, errors: [l(:error_asap_calendar_conflict)] }, status: :conflict
    when :forbidden
      render json: { errors: [l(:error_asap_calendar_not_allowed)] }, status: :forbidden
    else
      render_create_errors(result.errors.presence || [l(:error_asap_calendar_undo)])
    end
  end

  def target_projects
    Issue.allowed_target_projects(User.current, nil, @project&.self_and_descendants).reorder(:lft)
  end

  def render_create_errors(errors)
    render json: { errors: errors }, status: :unprocessable_entity
  end

  # Same right as the core calendar page
  def find_calendar_project
    @project = Project.find(params[:project_id]) if params[:project_id].present?
    deny_access unless User.current.allowed_to?({ controller: 'calendars', action: 'show' }, @project, global: @project.nil?)
  rescue ActiveRecord::RecordNotFound
    render_404
  end

  def parse_date(value)
    Date.iso8601(value.to_s)
  rescue Date::Error
    nil
  end
end
