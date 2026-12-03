require_dependency 'issues_helper'

module RedmineAsapTheme
  module IssuesHelperPatch
    INLINE_EDIT_CF_FORMATS = %w[list list_optional string link int float date text version].freeze

    # The delay is a comment on the date: it gets its own, lighter, style
    def issue_due_date_details(issue)
      return super if issue&.due_date.nil? || issue.closed?

      safe_join([format_date(issue.due_date), ' ',
                 content_tag(:span, "(#{due_date_distance_in_words(issue.due_date)})", class: 'due-distance')])
    end

    def render_issue_subject_with_tree(issue)
      if defined?(params) && params[:panel].present?
        return content_tag('h3', h(issue.subject))
      end

      ancestors = issue.root? ? [] : issue.ancestors.visible.to_a
      ancestor_items = ancestors.map { |ancestor| ancestor_badge(ancestor) }
      return content_tag('h3', h(issue.subject)) if ancestor_items.empty?

      content_tag(:div, class: "flex flex-col") do
        crumbs_line(ancestor_items) + content_tag('h3', h(issue.subject))
      end
    end

    # Side panel: parent tasks, then the tracker badge, which changes the tracker when allowed
    def panel_issue_crumbs(issue)
      ancestors = issue.root? ? [] : issue.ancestors.visible.to_a
      crumbs_line(ancestors.map { |ancestor| ancestor_badge(ancestor) } + [panel_tracker_badge(issue)])
    end

    def ancestor_badge(ancestor)
      badge = content_tag(:span,
        "#{ancestor.tracker.name} ##{ancestor.id}",
        class: "rounded px-1.5 py-0.5 text-[11px] font-medium",
        style: "background-color: #{ancestor.tracker.bg_color}; color: #{ancestor.tracker.text_color};"
      )
      link_to(badge, issue_path(ancestor), title: ancestor.subject, class: "hover:opacity-75")
    end

    def crumbs_line(items)
      separator = content_tag(:span, ' › ', class: "text-gray-400 dark:text-gray-500 text-xs")
      crumbs = safe_join(items.each_with_index.map { |item, i| i < items.size - 1 ? item + separator : item })
      content_tag(:div, crumbs, class: "flex items-center flex-wrap gap-x-0.5 gap-y-1 mb-1")
    end

    def panel_tracker_badge(issue)
      label = "#{issue.tracker.name} ##{issue.id}"
      style = "background-color: #{issue.tracker.bg_color}; color: #{issue.tracker.text_color};"
      css = "rounded px-1.5 py-0.5 text-[11px] font-medium"
      trackers = issue.attributes_editable? && issue.safe_attribute?('tracker_id') ? issue.allowed_target_trackers.to_a : []
      return content_tag(:span, label, class: css, style: style) if (trackers - [issue.tracker]).empty?

      filled = issue.visible_custom_field_values.select { |v| Array(v.value).any?(&:present?) }.map(&:custom_field)
      options = trackers.map do |tracker|
        # Filled custom fields the other tracker does not have: asked for confirmation
        lost = filled.reject { |field| field.tracker_ids.include?(tracker.id) }.map(&:name)
        content_tag(:option, tracker.name, value: tracker.id, selected: tracker == issue.tracker,
                    data: { lost: lost.join(', ').presence })
      end
      select = content_tag(:select, safe_join(options),
                           class: "asap-tracker-switch__select", 'aria-label': l(:label_asap_change_tracker),
                           data: { tracker_switch_target: 'select', action: 'change->tracker-switch#change' })
      chevron = content_tag(:span, '', class: "asap-tracker-switch__chevron", 'aria-hidden': true)
      content_tag(:span, content_tag(:span, label) + chevron + select,
                  class: "asap-tracker-switch #{css}", style: style, title: l(:label_asap_change_tracker),
                  data: { controller: 'tracker-switch', tracker_switch_issue_id_value: issue.id,
                          tracker_switch_lost_value: l(:text_asap_tracker_lost_fields),
                          tracker_switch_refused_value: l(:text_asap_tracker_refused) })
    end

    def issue_heading(issue)
      text = "#{issue.tracker.name} ##{issue.id}"
      content_tag(
        'span',
        text,
        class: "rounded-r px-2.5 py-0.5 text-xs font-medium",
        style: "background-color: #{issue.tracker.bg_color}; color: #{issue.tracker.text_color};"
      )
    end

    def render_issue_status(issue)
      content_tag(
        :span,
        issue.status.name,
        class: "rounded px-2.5 py-0.5 text-xs font-medium",
        style: "background-color: #{issue.status.bg_color}; color: #{issue.status.text_color};"
      )
    end

   class IssueFieldsRows
    include ActionView::Helpers::TagHelper
      include ApplicationHelper
     include IssuesHelper

        def initialize(issue)
        @issue = issue
        @left = []
        @right = []
      end

      def left(*args)
        args.any? ? @left << cells(*args) : @left
      end

      def right(*args)
        args.any? ? @right << cells(*args) : @right
      end

      def size
        [@left.size, @right.size].max
      end

      def to_html
        all_cells = interleave(@left, @right)
        safe_join(all_cells)
      end

      def interleave(left, right)
        [left.size, right.size].max.times.flat_map { |i| [left[i], right[i]].compact }
      end

      def cells(label, text, options={})
        options[:class] = [options[:class] || "", 'attribute'].join(' ')
        if label == l(:field_status)
          text = content_tag(
            'span',
            @issue.status.name,
            class: "rounded px-2.5 py-0.5 text-xs font-medium",
            style: "background-color: #{@issue.status.bg_color}; color: #{@issue.status.text_color};"
          )
        end

        content_tag(
          'div',
          content_tag('div', label + ":", class: 'label') +
            content_tag('div', text, class: 'value'),
          options
        )
      end
   end


    def compact_panel?
      params[:panel].present? && params[:pview] == 'compact'
    end

    def issue_history_default_tab
      return super unless params[:panel].present?

      tab = panel_history_default_tab
      # notes / properties are filters of the "Activity" tab in the compact panel
      compact_panel? && %w[notes properties].include?(tab) ? 'history' : tab
    end

    def panel_history_default_tab
      user_default_tab = User.current.pref.history_default_tab
      case user_default_tab
      when 'last_tab_visited'
        cookies['history_last_tab'].presence || 'notes'
      when ''
        'notes'
      else
        user_default_tab
      end
    end

    def issue_history_tabs
      tabs = super
      return tabs unless params[:panel].present?

      # Prevent URL changes when switching tabs in panel mode
      tabs = tabs.map do |tab|
        next tab unless tab[:onclick]&.include?('this.href')
        tab.merge(onclick: tab[:onclick].gsub('this.href', 'undefined'))
      end

      if compact_panel?
        tabs = tabs.reject { |t| %w[notes properties].include?(t[:name]) }.map do |t|
          t[:name] == 'history' ? t.merge(label: :label_panel_activity, count: @journals.size) : t
        end
      end

      files_count     = @issue.attachments.size
      subtasks_count  = @issue.leaf? ? 0 : @issue.children.visible.size
      relations_count = (@relations || []).size

      tabs << {
        name: 'panel_files',
        label: :label_attachment_plural,
        onclick: 'showTab("panel_files", undefined)',
        count: files_count > 0 ? files_count : nil
      }

      if !@issue.leaf? || User.current.allowed_to?(:manage_subtasks, @project) ||
         @relations.present? || User.current.allowed_to?(:manage_issue_relations, @project)
        tabs << {
          name: 'panel_relations',
          label: :label_relations,
          onclick: 'showTab("panel_relations", undefined)',
          count: (subtasks_count + relations_count) > 0 ? subtasks_count + relations_count : nil
        }
      end

      tabs
    end

   def issue_fields_rows
      issue = @issue
      r = IssueFieldsRows.new(issue)
      yield r
      r.to_html
    end

    def render_half_width_custom_fields_rows(issue)
      values = issue.visible_custom_field_values.reject { |v| v.custom_field.full_width_layout? }
      return if values.empty?

      editable = issue.attributes_editable?
      items = safe_join(values.map do |value|
        cf = value.custom_field
        value_tag = if editable && INLINE_EDIT_CF_FORMATS.include?(cf.field_format) && inline_editable_cf?(issue, cf)
          inline_edit_cf_tag(issue, value)
        else
          custom_field_value_tag(value)
        end
        label = content_tag('div', custom_field_name_tag(cf).to_s + ':', class: 'label')
        val   = content_tag('div', value_tag, class: 'value')
        content_tag('div', label + val, class: "attribute #{cf.css_classes}".strip)
      end)
      items
    end

    def render_full_width_custom_fields_rows(issue)
      values = issue.visible_custom_field_values.select { |v| v.custom_field.full_width_layout? }
      return if values.empty?

      editable = issue.attributes_editable?
      s = ''.html_safe
      values.each do |value|
        cf = value.custom_field
        if editable && cf.field_format == 'text' && inline_editable_cf?(issue, cf)
          value_tag = inline_edit_cf_tag(issue, value)
        else
          value_tag = custom_field_value_tag(value)
          next if value_tag.blank?
        end
        content =
          content_tag('hr') +
          content_tag('p', content_tag('strong', custom_field_name_tag(cf))) +
          content_tag('div', value_tag, class: 'value')
        s << content_tag('div', content, class: "#{cf.css_classes} attribute")
      end
      s
    end

    private

    def inline_editable_cf?(issue, cf)
      issue.editable_custom_field_values.any? { |v| v.custom_field_id == cf.id }
    end

    def inline_edit_cf_tag(issue, cf_value)
      cf = cf_value.custom_field
      current = cf_value.value.to_s
      field_name = "cf_#{cf.id}"

      display_html = custom_field_value_tag(cf_value).presence || '-'
      display = content_tag(:span, display_html.html_safe,
        data: { field_edit_target: 'display', action: 'click->field-edit#edit' },
        class: 'cursor-pointer hover:bg-gray-200 dark:hover:bg-gray-600 px-1 rounded block -mx-1'
      )

      input_el, extra_data = cf_input_for(cf, current, issue)
      cancel_btn = content_tag(:button, '✕',
        data: { action: 'click->field-edit#cancel' },
        type: 'button',
        class: 'ml-1 mt-1 px-2 py-0.5 bg-gray-200 dark:bg-gray-600 rounded text-xs hover:bg-gray-300 cursor-pointer'
      )
      editor = content_tag(:div, input_el + cancel_btn,
        data: { field_edit_target: 'editor' },
        class: 'hidden!'
      )

      content_tag(:div, display + editor,
        data: {
          controller: 'field-edit',
          field_edit_issue_id_value: issue.id,
          field_edit_field_value: field_name,
          field_edit_user_value: User.current.id
        }.merge(extra_data)
      )
    end

    def cf_input_for(cf, current, issue = nil)
      input_class = 'border border-blue-400 rounded px-2 py-1 text-xs w-full dark:bg-gray-600 dark:text-gray-100'
      save_btn = content_tag(:button, '✓',
        data: { action: 'click->field-edit#save' }, type: 'button',
        class: 'mt-1 px-2 py-0.5 bg-blue-600 text-white rounded text-xs hover:bg-blue-700 cursor-pointer'
      )
      buttons = content_tag(:div, save_btn + ' '.html_safe, class: 'flex gap-1')

      case cf.field_format
      when 'list', 'list_optional'
        options_html = safe_join(
          [content_tag(:option, '—', value: '')] +
          cf.possible_values.map { |v| content_tag(:option, v, value: v, selected: v == current) }
        )
        input = content_tag(:select, options_html,
          data: { field_edit_target: 'input', action: 'change->field-edit#save' },
          class: input_class
        )
        [input, {}]
      when 'string', 'link'
        input = tag(:input, type: 'text', value: current,
          data: { field_edit_target: 'input', action: 'keydown->field-edit#keydown' },
          class: input_class)
        [input + buttons, {}]
      when 'int'
        input = tag(:input, type: 'number', step: '1', value: current,
          data: { field_edit_target: 'input', action: 'keydown->field-edit#keydown' },
          class: input_class)
        [input + buttons, {}]
      when 'float'
        input = tag(:input, type: 'number', step: 'any', value: current,
          data: { field_edit_target: 'input', action: 'keydown->field-edit#keydown' },
          class: input_class)
        [input + buttons, {}]
      when 'date'
        input = tag(:input, type: 'date', value: current,
          data: { field_edit_target: 'input', action: 'keydown->field-edit#keydown' },
          class: input_class)
        [input + buttons, {}]
      when 'text'
        input = content_tag(:textarea, current,
          data: { field_edit_target: 'input', action: 'keydown->field-edit#keydown' },
          rows: 4, class: input_class)
        [input + buttons, { field_edit_type_value: 'textarea' }]
      when 'version'
        versions = cf.possible_values_options(issue)
        options_html = safe_join(
          [content_tag(:option, '—', value: '')] +
          versions.map { |name, id| content_tag(:option, name, value: id.to_s, selected: id.to_s == current) }
        )
        input = content_tag(:select, options_html,
          data: { field_edit_target: 'input', action: 'change->field-edit#save' },
          class: input_class
        )
        [input, {}]
      end
    end
  end
end


# Patch propre
# IssuesHelper.include RedmineAsapTheme::IssuesHelperPatch
Rails.application.config.after_initialize do
  IssuesHelper.prepend RedmineAsapTheme::IssuesHelperPatch
end
