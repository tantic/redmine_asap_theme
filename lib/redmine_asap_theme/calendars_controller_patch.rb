require_dependency 'calendars_controller'

module RedmineAsapTheme
  # When enabled in the theme settings, the core calendar page keeps its URL, menu, filters and
  # saved queries, and only the grid is replaced
  module CalendarsControllerPatch
    VIEWS = %w[month week].freeze

    def self.enabled?
      Setting.plugin_redmine_asap_theme.to_h['project_calendar'].to_s == 'true'
    end

    def show
      return super unless CalendarsControllerPatch.enabled? && request.format.html? && !request.xhr?

      @date = asap_calendar_date
      # A saved or shared address keeps its view; otherwise the last one chosen
      pref = User.current.pref
      @view = [params[:view], pref[:calendar_view]].find { |v| VIEWS.include?(v) } || VIEWS.first
      @weekends = pref[:calendar_weekends].to_s != '0'
      retrieve_query
      @query.group_by = nil
      @query.sort_criteria = nil
      render template: 'asap_calendars/show'
    end

    private

    # year + month, and the day for the week view; today when the shown month is the current one
    def asap_calendar_date
      today = User.current.today
      year = params[:year].to_i
      month = params[:month].to_i
      return today unless year > 1900 && month.between?(1, 12)

      day = params[:day].to_i
      return Date.new(year, month, day) if day.positive? && Date.valid_date?(year, month, day)

      today.year == year && today.month == month ? today : Date.new(year, month, 1)
    end
  end
end

CalendarsController.prepend RedmineAsapTheme::CalendarsControllerPatch
