require 'nokogiri'

module RedmineAsapTheme
  # Icons used by the left project menu. Admin can map any menu item name to one of ICONS.
  module MenuIcons
    ICONS = {
      'layout-dashboard' => '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
      'activity'         => '<path d="M3 12h4l3 8l4-16l3 8h4"/>',
      'flag'             => '<path d="M5 21v-16"/><path d="M5 5h13l-2 4l2 4h-13"/>',
      'columns'          => '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>',
      'clock'            => '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
      'gantt'            => '<path d="M4 6h8M8 12h10M6 18h7"/>',
      'calendar'         => '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M16 3v4M8 3v4M4 11h16"/>',
      'megaphone'        => '<path d="M4 10v4h3l7 4V6L7 10z"/><path d="M17 9a4 4 0 0 1 0 6"/>',
      'file'             => '<path d="M14 3v5h5"/><path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2z"/>',
      'book'             => '<path d="M5 19V6a2 2 0 0 1 2-2h11v14H7a2 2 0 0 0-2 2a2 2 0 0 0 2 2h11"/>',
      'folder'           => '<path d="M4 6a2 2 0 0 1 2-2h4l3 3h5a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>',
      'git-branch'       => '<circle cx="6" cy="18" r="2"/><circle cx="6" cy="6" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 8v8M18 10a6 6 0 0 1-6 6h-2"/>',
      'sliders'          => '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
      'chart-bar'        => '<path d="M3 20h18M6 20v-8M11 20v-12M16 20v-5M21 20v-9"/>',
      'users'            => '<circle cx="9" cy="8" r="3"/><path d="M3 20v-1a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v1"/><circle cx="17" cy="9" r="2"/><path d="M17 14a4 4 0 0 1 4 4v1"/>',
      'message'          => '<path d="M4 5h16v11h-9l-5 4v-4H4z"/>',
      'tag'              => '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1"/>',
      'list-check'       => '<path d="M4 6l1 1l2-2M4 12l1 1l2-2M4 18l1 1l2-2M11 6h9M11 12h9M11 18h9"/>',
      'sitemap'          => '<rect x="10" y="3" width="4" height="4"/><rect x="3" y="17" width="4" height="4"/><rect x="10" y="17" width="4" height="4"/><rect x="17" y="17" width="4" height="4"/><path d="M5 17v-3h14v3M12 7v7"/>',
      'bulb'             => '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-4 10.5c.6.6 1 1.4 1 2.5h6c0-1.1.4-1.9 1-2.5A6 6 0 0 0 12 3z"/>',
      'star'             => '<path d="M12 4l2.5 5l5.5.8l-4 3.9l1 5.5l-5-2.6l-5 2.6l1-5.5l-4-3.9l5.5-.8z"/>',
      'bookmark'         => '<path d="M6 4h12v16l-6-4l-6 4z"/>',
      'link'             => '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
      'mail'             => '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6l9-6"/>',
      'database'         => '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
      'code'             => '<path d="M8 8l-5 4l5 4M16 8l5 4l-5 4M14 4l-4 16"/>',
      'shield'           => '<path d="M12 3l8 3v6c0 5-3.5 8-8 9c-4.5-1-8-4-8-9V6z"/>',
      'target'           => '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
      'clipboard'        => '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4h6v3H9zM9 12h6M9 16h4"/>',
      'paperclip'        => '<path d="M15 7l-6.5 6.5a2.1 2.1 0 0 0 3 3L18 10a4 4 0 0 0-5.7-5.7l-6.8 6.8a6 6 0 0 0 8.5 8.5l5.5-5.5"/>',
      'puzzle'           => '<path d="M4 8h3a2 2 0 1 1 4 0h3v4a2 2 0 1 1 0 4v4H4z"/><path d="M14 8h6v12h-6"/>',
      'home'             => '<path d="M5 12H3l9-9l9 9h-2"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>',
      'circle'           => '<circle cx="12" cy="12" r="4"/>'
    }.freeze

    DEFAULTS = {
      'overview' => 'layout-dashboard', 'activity' => 'activity', 'roadmap' => 'flag',
      'issues' => 'columns', 'time-entries' => 'clock', 'gantt' => 'gantt', 'calendar' => 'calendar',
      'news' => 'megaphone', 'documents' => 'file', 'wiki' => 'book', 'files' => 'folder',
      'repository' => 'git-branch', 'boards' => 'message', 'settings' => 'sliders',
      'easy-gantt' => 'gantt', 'easy-wbs' => 'sitemap', 'agile' => 'columns', 'checklists' => 'list-check',
      'home' => 'home', 'my-page' => 'layout-dashboard', 'projects' => 'folder',
      'reports' => 'chart-bar', 'dmsf' => 'folder', 'members' => 'users'
    }.freeze

    MENUS = %i[project_menu application_menu].freeze

    module_function

    def custom
      (Setting.plugin_redmine_asap_theme['menu_icons'] || {}).to_h
    end

    # name: dasherized menu item name
    def icon_for(name)
      c = custom[name.to_s]
      return c if c.present? && ICONS.key?(c)
      DEFAULTS[name.to_s] || 'circle'
    end

    def svg(icon)
      %(<svg class="menu-ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">#{ICONS[icon] || ICONS['circle']}</svg>)
    end

    # All root menu entries (except the "+" dropdown): [[menu, dasherized name, caption]]
    def entries
      MENUS.flat_map do |menu|
        Redmine::MenuManager.items(menu).root.children.filter_map do |n|
          next if n.name.to_s.start_with?('new_')
          [menu, n.name.to_s.dasherize, (n.caption rescue n.name.to_s.humanize)]
        end
      end.push(['general', 'home', I18n.t(:label_home)], ['general', 'my-page', I18n.t(:label_my_page)])
         .uniq { |_, name, _| name }
    end

    # Adds the icon and wraps the label of each root link of a rendered menu
    def decorate(html)
      return html if html.blank?
      names = entries.map { |_, n, _| n }
      frag = Nokogiri::HTML::DocumentFragment.parse(html)
      frag.css('li > a').each do |a|
        next if a['class'].to_s.include?('new-object') || a.ancestors('.menu-children').any?
        name = (a['class'].to_s.split & names).first
        configured = name && custom[name].present?
        existing = a.at_xpath('./svg')
        next if existing && !configured
        existing&.remove
        text = a.inner_html
        a['title'] = a.text.strip
        a.inner_html = %(%%ICON:#{icon_for(name)}%%<span class="menu-label">#{text}</span>)
      end
      # svg is injected after serialization: the HTML parser lowercases viewBox
      frag.to_html.gsub(/%%ICON:([\w-]+)%%/) { svg(Regexp.last_match(1)) }.html_safe
    end
  end
end
