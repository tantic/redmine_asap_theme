# Public holidays: Redmine only knows the non working days of the week
module AsapHolidays
  module_function

  # The holiday settings are edited in the Pilot plugin; without it, French holidays apply
  def settings
    Redmine::Plugin.installed?(:redmine_asap_pilot) ? Setting.plugin_redmine_asap_pilot.to_h : {}
  end

  # ISO dates of the holidays between two dates: French ones (unless disabled) plus the
  # extra closing days typed in the plugin settings
  def holidays(from, to)
    return [] unless from && to && from <= to

    days = extra_days
    unless settings['french_holidays'].to_s == '0'
      (from.year..to.year).each { |year| days.concat(french_holidays(year)) }
    end
    days.uniq.select { |d| d >= from && d <= to }.sort.map(&:iso8601)
  end

  def french_holidays(year)
    easter = easter_sunday(year)
    fixed = [[1, 1], [5, 1], [5, 8], [7, 14], [8, 15], [11, 1], [11, 11], [12, 25]].map { |m, d| Date.new(year, m, d) }
    # Easter Monday, Ascension, Whit Monday
    fixed + [easter + 1, easter + 39, easter + 50]
  end

  # Anonymous Gregorian algorithm
  def easter_sunday(year)
    a = year % 19
    b, c = year.divmod(100)
    d, e = b.divmod(4)
    g = (8 * b + 13) / 25
    h = (19 * a + b - d - g + 15) % 30
    i, k = c.divmod(4)
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 19 * l) / 433
    month = (h + l - 7 * m + 90) / 25
    Date.new(year, month, (h + l - 7 * m + 33 * month + 19) % 32)
  end

  # "14/05/2027" or "2027-05-14", separated by spaces, commas or new lines
  def extra_days
    settings['extra_holidays'].to_s.split(/[\s,;]+/).filter_map do |text|
      format = text.include?('/') ? '%d/%m/%Y' : '%Y-%m-%d'
      Date.strptime(text, format) if text.match?(%r{\A(\d{1,2}/\d{1,2}/\d{4}|\d{4}-\d{2}-\d{2})\z})
    rescue ArgumentError
      nil
    end
  end
end
