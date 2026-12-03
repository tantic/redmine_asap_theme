class BoardPositionsController < ApplicationController
  before_action :require_login

  def update_card
    issue = Issue.find(params[:issue_id])
    return head :forbidden unless issue.visible?
    return head :forbidden unless User.current.allowed_to?(:edit_issues, issue.project)

    column_type = params[:column_type].presence_in(%w[status version]) || 'status'
    column_id   = params[:column_id].to_s

    safe_attrs = {}
    %w[status_id fixed_version_id category_id assigned_to_id priority_id tracker_id parent_issue_id].each do |f|
      safe_attrs[f] = params[f] if params.key?(f)
    end

    issue.init_journal(User.current)
    issue.safe_attributes = safe_attrs

    if issue.save
      applied = if column_type == 'version'
        expected = column_id.present? && column_id != '0' ? column_id.to_i : nil
        issue.fixed_version_id == expected
      else
        issue.status_id == column_id.to_i
      end
      render json: { applied: applied }
    else
      render json: { applied: false }, status: :unprocessable_entity
    end
  end

  # Fresh HTML of one card (after a change made by drag & drop)
  def card
    issue = Issue.visible.find(params[:issue_id])
    html = view_context.render(partial: 'issues/board_cards', formats: [:html],
                               locals: { issues: [issue], more: false, offset: 0, column_id: 0 })
    render json: { html: html }
  end

  # Statuses the workflow lets the user move this issue to
  def allowed_statuses
    issue = Issue.visible.find(params[:issue_id])
    return head :forbidden unless User.current.allowed_to?(:edit_issues, issue.project)

    statuses = issue.new_statuses_allowed_to(User.current).reject { |s| s.id == issue.status_id }
    render json: statuses.map { |s| { id: s.id, name: s.name, position: s.position } }
  end

  # Set (or clear with an empty limit) the WIP limit of a column
  def wip
    project = Project.find(params[:project_id])
    return head :forbidden unless User.current.allowed_to?(:edit_project, project)

    type = params[:column_type].presence_in(%w[status version]) || 'status'
    rec  = BoardWipLimit.find_or_initialize_by(project_id: project.id, column_type: type, column_id: params[:column_id].to_i)
    limit = params[:limit].to_i
    if limit > 0
      rec.update!(wip_limit: limit)
    else
      rec.destroy if rec.persisted?
    end
    render json: { limit: limit > 0 ? limit : nil }
  end

  def create_card
    project = Project.find(params[:project_id])
    return head :forbidden unless User.current.allowed_to?(:add_issues, project)

    subject = params[:subject].to_s.strip
    return render json: { errors: [l(:error_blank_subject, default: 'Subject cannot be blank')] }, status: :unprocessable_entity if subject.blank?

    by_version    = params[:column_type] == 'version'
    target_status = by_version ? nil : params[:column_id].to_i

    # The workflow decides which statuses a new issue may start with, and that
    # depends on the tracker: take the tracker last used by the user if it
    # allows the column's status, else the first allowed tracker that does.
    last_tracker_id = Issue.where(project_id: project.id, author_id: User.current.id).order(id: :desc).limit(1).pluck(:tracker_id).first
    trackers = Issue.allowed_target_trackers(project, User.current).to_a.sort_by { |t| t.id == last_tracker_id ? 0 : 1 }
    chosen = params[:tracker_id].presence && trackers.find { |t| t.id == params[:tracker_id].to_i }
    trackers = [chosen] if chosen
    issue = trackers.each do |t|
      candidate = Issue.new(project: project, author: User.current)
      candidate.tracker = t
      break candidate if target_status.nil? || candidate.new_statuses_allowed_to(User.current).map(&:id).include?(target_status)
    end
    unless issue.is_a?(Issue)
      msg = chosen ? "Le tracker #{chosen.name} ne permet pas de créer une demande directement dans cette colonne (workflow)." :
                     "Le workflow du projet n'autorise aucun tracker à créer une demande directement dans cette colonne."
      return render json: { errors: [msg] },
                    status: :unprocessable_entity
    end

    attrs = { 'subject' => subject }
    by_version ? attrs['fixed_version_id'] = params[:column_id].to_i.nonzero? : attrs['status_id'] = target_status
    issue.safe_attributes = attrs.compact

    if issue.save
      html = view_context.render(partial: 'issues/board_card', formats: [:html],
                                 locals: { issue: issue, cl_badge: {}, info: {} })
      render json: { html: html, id: issue.id, status_id: issue.status_id, fixed_version_id: issue.fixed_version_id }
    else
      render json: { errors: issue.errors.full_messages }, status: :unprocessable_entity
    end
  end

  def reorder
    project_id  = params[:project_id].to_i
    column_id   = (params[:column_id] || params[:status_id]).to_i
    column_type = params[:column_type].presence_in(%w[status version]) || 'status'
    issue_ids   = Array(params[:issue_ids]).map(&:to_i)

    return head :bad_request if project_id.zero? || column_id.zero?
    return head :forbidden unless User.current.allowed_to?(:edit_issues, Project.find(project_id))

    ActiveRecord::Base.transaction do
      issue_ids.each_with_index do |issue_id, position|
        BoardCardPosition
          .find_or_initialize_by(issue_id: issue_id, status_id: column_id, project_id: project_id, column_type: column_type)
          .update!(position: position)
      end
    end

    head :ok
  end
end
