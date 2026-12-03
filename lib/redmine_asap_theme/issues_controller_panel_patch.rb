require_dependency 'issues_controller'

module RedmineAsapTheme
  module IssuesControllerPanelPatch
    def self.prepended(base)
      # Redmine renders index with `layout: !request.xhr?`: board fragments (cards / counts)
      # must look like XHR requests, otherwise `layout: true` finds no layout to use
      base.before_action :flag_board_fragment_as_xhr, only: :index
    end

    def flag_board_fragment_as_xhr
      return unless params[:board_cards].present? || params[:board_counts].present?

      request.headers['X-Requested-With'] = 'XMLHttpRequest'
    end
    def _layout(*args)
      return false if (params[:board_cards].present? || params[:board_counts].present?) && action_name == 'index'
      if params[:panel].present? && action_name.in?(%w[show new create edit update])
        turbo_panel = Setting.plugin_redmine_asap_theme['turbo_panel'].to_s == 'true'
        return turbo_panel ? 'panel_turbo' : 'panel'
      end
      super
    end

    # Preserve more fields when clicking "Créer et continuer"
    def redirect_after_create
      return super unless params[:continue]

      url_params = {}
      base_subject = @issue.subject.sub(/ \((\d+)\)$/, '')
      last_n       = @issue.subject[/ \((\d+)\)$/, 1].to_i
      next_subject = "#{base_subject} (#{last_n + 1})"

      url_params[:issue] = {
        tracker_id:       @issue.tracker_id,
        status_id:        @issue.status_id,
        parent_issue_id:  @issue.parent_issue_id,
        priority_id:      @issue.priority_id,
        assigned_to_id:   @issue.assigned_to_id,
        category_id:      @issue.category_id,
        fixed_version_id: @issue.fixed_version_id,
        done_ratio:       @issue.done_ratio,
        start_date:       @issue.start_date,
        due_date:         @issue.due_date,
        subject:          next_subject
      }.compact
      url_params[:back_url] = params[:back_url].presence

      if params[:project_id]
        redirect_to new_project_issue_path(@issue.project, url_params)
      else
        url_params[:issue][:project_id] = @issue.project_id
        redirect_to new_issue_path(url_params)
      end
    end
  end
end

IssuesController.prepend RedmineAsapTheme::IssuesControllerPanelPatch
