require_dependency "application_helper"
module RedmineAsapTheme
  module ApplicationHelperPatch
    def self.included(base)
      base.class_eval do
          alias_method :project_parent_breadcrumb_patch, :project_parent_breadcrumb
          alias_method :project_parent_breadcrumb, :project_parent_breadcrumb_patch

          alias_method :project_children_breadcrumb_patch, :project_children_breadcrumb
          alias_method :project_children_breadcrumb, :project_children_breadcrumb_patch
      end
    end


    def format_activity_description(text)
      h(
        strip_tags(text.to_s).slice(0, 10240)
        .gsub(%r{(^>.*?(?:\r?\n))(?:>.*?(?:\r?\n)+)+}m, "\\1> ...\n")
        .truncate(240)
      ).gsub(/[\r\n]+/, "<br>").html_safe
    end

    def format_object(object, *args, &block)
      if object.is_a?(CustomValue) || object.is_a?(CustomFieldValue)
        options = args.first.is_a?(Hash) ? args.first : {}
        html = options.fetch(:html, true)
        if html
          settings = Setting.plugin_redmine_asap_theme
          cf_id = settings['cf_icon_field_id'].to_s
          if cf_id.present? && object.custom_field&.id.to_s == cf_id
            icon_mapping = settings['cf_icon_mapping'] || {}
            value = object.value.to_s
            icon = icon_mapping[value].to_s
            if icon.present?
              return content_tag(:span, icon, class: 'cf-icon-badge', title: h(value))
            end
          end
        end
      end
      super
    end

    # Two letters and a colour that stays the same for a given project
    def rail_project_badge(project)
      words = project.name.scan(/[[:alnum:]]+/)
      initials = words.size > 1 ? words.first(2).map { |w| w[0] }.join : words.first.to_s[0, 2]
      hue = Zlib.crc32(project.identifier.to_s) % 360
      content_tag(:span, initials.upcase, class: 'w-full h-full flex items-center justify-center',
                                          style: "background-color:hsl(#{hue},55%,38%)")
    end

    def render_project_jump_box
      projects = projects_for_jump_box(User.current)
      if @project && @project.persisted?
        # text = @project.name_was
        text = project_logo_avatar(@project, 'w-6 h-6 mr-2 rounded-sm') + content_tag('span', @project.name_was, :class => 'font-normal text-xs line-clamp-2')
      end
      text ||= l(:label_jump_to_a_project)
      url = autocomplete_projects_path(:format => 'js', :jump => current_menu_item)
      trigger = content_tag('span', text, :class => 'drdn-trigger')
      q = text_field_tag('q', '', :id => 'projects-quick-search',
                         :class => 'autocomplete',
                         :data => {:automcomplete_url => url},
                         :autocomplete => 'off')
      all = link_to(l(:label_project_all), projects_path(:jump => current_menu_item),
                    :class => (@project.nil? && controller.class.main_menu ? 'selected' : nil))
      content =
        content_tag('div',
                    content_tag('div', q, :class => 'quick-search') +
                      content_tag('div', render_projects_for_jump_box(projects, selected: @project),
                                  :class => 'drdn-items projects selection') +
                      content_tag('div', all, :class => 'drdn-items all-projects selection'),
                    :class => 'drdn-content')
      content_tag('div', trigger + content, :id => "project-jump", :class => "drdn")
    end

    def project_parent_breadcrumb
      if @project.nil? || @project.new_record?
        content_tag(:div, '&#47;'.html_safe, :id => 'menu-breadcrumb-empty')
      else
          b = []
          c = []
          ancestors = (@project.root? ? [] : @project.ancestors.visible.to_a)
          if ancestors.any?
              b << content_tag(:div, '&#47;'.html_safe, :id => 'menu-breadcrumb')
              root = ancestors.shift
              c << link_to_project(root, {:jump => current_menu_item}, :class => 'root')
              c += ancestors.collect {|p| link_to_project(p, {:jump => current_menu_item}, :class => 'ancestor') }
          end
          if c.size > 0
              separator = content_tag(:span, ' &#47; '.html_safe, class: 'separator')
              path = safe_join(c[0..-1], separator)
              b = [content_tag(:div, path.html_safe, id: 'breadcrumbs', style: "display:none"), b]
          else
              b << content_tag(:div, '&#47;'.html_safe, :id => 'menu-breadcrumb-empty')
          end
          safe_join b.reverse
      end
    end

    def project_children_breadcrumb
        if @project.nil? || @project.new_record?

        else
            b = []
            c = []
            children = @project.children.visible.to_a
            chevron = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"><path fill="none" d="M0 0h24v24H0z"/><path d="M13.172 12l-4.95-4.95 1.414-1.414L16 12l-6.364 6.364-1.414-1.414z" fill="rgba(255,255,255,1)"/></svg>'
            if children.any?
                icone = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"><path fill="none" d="M0 0h24v24H0z"/><path d="M12 3c-.825 0-1.5.675-1.5 1.5S11.175 6 12 6s1.5-.675 1.5-1.5S12.825 3 12 3zm0 15c-.825 0-1.5.675-1.5 1.5S11.175 21 12 21s1.5-.675 1.5-1.5S12.825 18 12 18zm0-7.5c-.825 0-1.5.675-1.5 1.5s.675 1.5 1.5 1.5 1.5-.675 1.5-1.5-.675-1.5-1.5-1.5z" fill="rgba(255,255,255,1)"/></svg>'
                b << content_tag(:a, icone.html_safe, :href => "#", :id => 'menu-breadcrumb-children')
                root = children.shift
                c << link_to_project(root, {:jump => current_menu_item}, :class => 'root')
                c += children.collect {|p| link_to_project(p, {:jump => current_menu_item}, :class => 'ancestor') }
            end
            if c.size > 0
                path = safe_join c
                b = [content_tag(:div, path.html_safe, id: 'breadcrumbs-children'), b]
            end
            safe_join b.reverse
        end
    end

    def copy_object_url_link(url)
      text = '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-4 h-4 mr-1">
      <path stroke-linecap="round" stroke-linejoin="round" d="M13.19 8.688a4.5 4.5 0 0 1 1.242 7.244l-4.5 4.5a4.5 4.5 0 0 1-6.364-6.364l1.757-1.757m13.35-.622 1.757-1.757a4.5 4.5 0 0 0-6.364-6.364l-4.5 4.5a4.5 4.5 0 0 0 1.242 7.244" />
    </svg>' + l(:button_copy_link)
      link_to_function(
        raw(text), 'copyDataClipboardTextToClipboard(this);',
        class: 'flex items-center text-gray-900! hover:bg-gray-50 px-4 py-2 text-xs',
        data: {'clipboard-text' => url}
      )
    end

    def project_logo_avatar(project, css_classes)
      logo = project.attachments.find { |a| a.description == 'logo' } ||
             Attachment.where(container_type: 'Project', container_id: project.id, description: 'logo').first
      if logo
        image_tag(Rails.application.routes.url_helpers.asap_project_logo_path(project),
                  class: css_classes, alt: project.name,
                  style: 'object-fit:contain;')
      else
        letter_avatar_tag(project.name, 300, class: css_classes)
      end
    end

    def link_to_project(project, options = {}, html_options = nil)
      avatar_size = options.delete(:avatar_size) || 8
      avatar_classes = "w-#{avatar_size} h-#{avatar_size} mr-2 rounded-sm"

      content = lambda {
        project_logo_avatar(project, avatar_classes) +
        content_tag(:span, project.name, class: "icon-plus icon-white font-normal text-xs text-gray-900 dark:text-gray-100 line-clamp-2")
      }

      if project.archived?
        content_tag :div, html_options, class: 'flex items-center' do
          content.call
        end
      else
        link_to project_url(project, { only_path: true }.merge(options)), html_options do
          content_tag :div, class: 'flex items-center truncate' do
            content.call
          end
        end
      end
    end



    # Displays a link to user's account page or group page
    def link_to_principal(principal, options={})
      # 1. Cas : liste de watchers (CollectionProxy)
      if principal.is_a?(Enumerable) && !principal.is_a?(User) && !principal.is_a?(Group)
        return principal.map { |p| link_to_principal(p, options) }.join(', ').html_safe
      end

      # 2. Ton code existant
      only_path = options[:only_path].nil? ? true : options[:only_path]

      case principal
      when User
        username = principal.name(options[:format])
        username = "@#{username}" if options[:mention]
        name = "<span style='display:inline-flex; align-items:center; gap:4px;' class='bg-white flex items-center text-nowrap justify-left text-xs dark:bg-gray-600 border border-gray-100 dark:border-gray-600 dark:hover:border-gray-500 hover:bg-gray-50 rounded px-2.5 py-1 text-gray-900 dark:text-gray-200 hover:text-blue-800'>#{avatar_with_local(principal, size: '18')} #{username}</span>".html_safe

        url = user_url(principal, only_path: only_path) if principal.active? || (User.current.admin? && principal.logged?)
        css_classes = principal.css_classes

      when Group
        name = principal.to_s
        url  = group_url(principal, only_path: only_path)
        css_classes = 'bg-white flex items-center justify-left text-xs dark:bg-gray-600 border ...'

      else
        # objets inattendus (types customs) → fallback
        name = principal.to_s
      end

      url ? link_to(principal_icon(principal).to_s.html_safe + name, url, class: css_classes) : h(name)
    end

    def render_projects_for_jump_box(projects, selected: nil, query: nil)
      if query.blank?
        jump_box = Redmine::ProjectJumpBox.new User.current
        bookmarked = jump_box.bookmarked_projects
        recents = jump_box.recently_used_projects
        projects_label = :label_project_all
      else
        projects_label = :label_result_plural
      end
      jump = params[:jump].presence || current_menu_item

      # Preload logos for all projects in the jump box (no N+1)
      all_jump_projects = [bookmarked, recents, projects].flatten.compact.uniq(&:id)
      all_jump_ids = all_jump_projects.map(&:id)
      logos_by_project_id = if all_jump_ids.any?
        Attachment.where(container_type: 'Project', container_id: all_jump_ids, description: 'logo')
                  .index_by(&:container_id)
      else
        {}
      end

      s = (+'').html_safe
      build_project_link = lambda do |project, level = 0|
        padding = level * 16
        logo = logos_by_project_id[project.id]
        avatar = if logo
          image_tag(Rails.application.routes.url_helpers.asap_project_logo_path(project),
                    class: 'w-6 h-6 mr-2 rounded-sm', alt: project.name,
                    style: 'object-fit:contain;')
        else
          letter_avatar_tag(project.name, 300, class: 'w-6 h-6 mr-2 rounded-sm')
        end
        text = avatar + content_tag('span', project.name, :class => 'font-normal text-xs line-clamp-2')
        s << link_to(text, project_path(project, :jump => jump),
                     :title => project.name,
                     :style => "padding-left:#{padding}px;",
                     :class => (project == selected ? 'selected flex items-center hover:bg-gray-50 px-2 ' : 'flex items-center hover:bg-gray-50 px-2'))
      end
      [
        [bookmarked, :label_optgroup_bookmarks, true],
        [recents,   :label_optgroup_recents,    false],
        [projects,  projects_label,             true]
      ].each do |projects, label, is_tree|
        next if projects.blank?

        s << content_tag(:strong, l(label))
        if is_tree
          project_tree(projects, &build_project_link)
        else
          # we do not want to render recently used projects as a tree, but in the
          # order they were used (most recent first)
          projects.each(&build_project_link)
        end
      end
      s
    end


    # Displays a link to +issue+ with its subject.
    # Examples:
    #
    #   link_to_issue(issue)                        # => Defect #6: This is the subject
    #   link_to_issue(issue, :truncate => 6)        # => Defect #6: This i...
    #   link_to_issue(issue, :subject => false)     # => Defect #6
    #   link_to_issue(issue, :project => true)      # => Foo - Defect #6
    #   link_to_issue(issue, :subject => false, :tracker => false)     # => #6
    #
    def link_to_issue(issue, options = {})
      title = nil
      subject = nil

      # Place l'ID après le nom du tracker dans le même span
      tracker_text = if options[:tracker] == false
        "##{issue.id}"
      else
        content_tag(
          'span',
          "#{issue.tracker} ##{issue.id}",
          class: "rounded-r px-2.5 py-0.5 text-xs font-medium",
          style: "background-color: #{issue.tracker.bg_color}; color: #{issue.tracker.text_color};"
        )
      end

      if options[:subject] == false
        title = issue.subject.truncate(60)
      else
        subject = issue.subject
        if truncate_length = options[:truncate]
          subject = subject.truncate(truncate_length)
        end
      end

      only_path = options[:only_path].nil? ? true : options[:only_path]

      s = link_to(
        tracker_text.html_safe,
        issue_url(issue, only_path: only_path),
        class: issue.css_classes,
        title: title
      )
      s << h(" #{subject}") if subject
      s = h("#{issue.project} - ") + s if options[:project]
      s
    end

    def svg_tag(icon_name, options={})
      file = File.read(Rails.root.join('public', 'plugin_assets', 'redmine_asap_theme', 'icons', "#{icon_name}"))
      doc = Nokogiri::HTML::DocumentFragment.parse file
      svg = doc.at_css 'svg'

      options.each {|attr, value| svg[attr.to_s] = value}

      doc.to_html.html_safe
    end

    def reorder_handle(object, options={})
    data = {
      :reorder_url => options[:url] || url_for(object),
      :reorder_param => options[:param] || object.class.name.underscore
    }
    content_tag('span', '',
                :class => "icon-only icon-sort-handle sort-handle button-icon",
                :data => data,
                :title => l(:button_sort))
  end

  end
end

# Rails.application.config.after_initialize do
#   ApplicationController.send(:helper, RedmineAsapTheme::ApplicationHelperPatch)
# end

Rails.application.config.after_initialize do
  ApplicationHelper.prepend RedmineAsapTheme::ApplicationHelperPatch
end
# ApplicationHelper.include RedmineAsapTheme::ApplicationHelperPatch
# ActionView::Base.prepend ApplicationHelper
