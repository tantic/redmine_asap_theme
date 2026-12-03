module RedmineAsapTheme
  module VersionsControllerPatch
    # Roadmap of a large project: the issues of a folded version are requested when it is opened
    def index
      remember_roadmap_filters if request.format.html? && User.current.logged?
      super
      return if performed? || !request.xhr? || params[:roadmap_version].blank?

      version = @versions.find { |v| v.id == params[:roadmap_version].to_i }
      return head(:not_found) unless version

      render partial: 'versions/roadmap_issues', locals: { issues: @issues_by_version[version].to_a }
    end

    private

    # The boxes of the right panel are kept per user and per project
    def remember_roadmap_filters
      all = (User.current.pref[:asap_roadmap_filters] || {}).dup
      before = all[@project.id]

      if params[:default_filters]
        all.delete(@project.id)
      elsif params.key?(:tracker_ids)
        return @roadmap_filters_stored = before.present? if request.xhr?

        all[@project.id] = { 'tracker_ids' => Array(params[:tracker_ids]).reject(&:blank?).map(&:to_s),
                             'with_subprojects' => params[:with_subprojects]&.to_s,
                             'completed' => params[:completed].present? }
      elsif before
        params[:tracker_ids] = before['tracker_ids']
        params[:with_subprojects] ||= before['with_subprojects'] if before['with_subprojects']
        params[:completed] ||= '1' if before['completed']
      end

      if all[@project.id] != before
        User.current.pref[:asap_roadmap_filters] = all
        User.current.pref.save
      end
      @roadmap_filters_stored = all[@project.id].present?
    end
  end
end

Rails.application.config.after_initialize do
  VersionsController.prepend RedmineAsapTheme::VersionsControllerPatch
end
