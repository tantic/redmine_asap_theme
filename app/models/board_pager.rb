# Per-column paging of the kanban (non grouped): loads only a page of cards per column
class BoardPager
  PAGE = 25

  # Quick filters of the board toolbar, sent as bf_q / bf_mine / bf_overdue / bf_blocked
  def self.filters_from(params)
    {
      q: params[:bf_q].to_s.strip,
      mine: params[:bf_mine] == '1',
      overdue: params[:bf_overdue] == '1',
      blocked: params[:bf_blocked] == '1'
    }
  end

  def self.apply_filters(scope, f)
    return scope if f.blank?

    if f[:q].present?
      like = "%#{ActiveRecord::Base.sanitize_sql_like(f[:q])}%"
      sql = ['issues.subject LIKE :like', 'issues.id = :id']
      if defined?(ActsAsTaggableOn::Tagging)
        tg, tn = ActsAsTaggableOn::Tagging.table_name, ActsAsTaggableOn::Tag.table_name
        sql << "issues.id IN (SELECT tg.taggable_id FROM #{tg} tg INNER JOIN #{tn} tgn ON tgn.id = tg.tag_id " \
               "WHERE tg.taggable_type = 'Issue' AND tgn.name LIKE :like)"
      end
      scope = scope.where(sql.join(' OR '), like: like, id: f[:q].delete('#').to_i)
    end
    scope = scope.where(issues: { assigned_to_id: User.current.id }) if f[:mine]
    scope = scope.where('issues.due_date < ? AND issue_statuses.is_closed = ?', Date.today, false) if f[:overdue]
    if f[:blocked]
      scope = scope.where("issues.id IN (SELECT ir.issue_to_id FROM issue_relations ir " \
                          "INNER JOIN issues bi ON bi.id = ir.issue_from_id " \
                          "INNER JOIN issue_statuses bs ON bs.id = bi.status_id " \
                          "WHERE ir.relation_type = 'blocks' AND bs.is_closed = ?)", false)
    end
    scope
  end

  def self.field(type)
    type == 'version' ? 'issues.fixed_version_id' : 'issues.status_id'
  end

  # { column_id (or nil for "no version") => count }
  def self.counts(query, type, filters = nil)
    apply_filters(query.base_scope, filters).reorder(nil).group(field(type)).count
  end

  NIL_KEY = '__nil__'.freeze

  # SQL expression of the group: association names (assigned_to...) become their foreign key
  def self.group_expr(query)
    stmt = query.group_by_statement.to_s
    ref = Issue.reflect_on_association(stmt.to_sym)
    ref&.belongs_to? ? "#{Issue.table_name}.#{ref.foreign_key}" : stmt
  end

  # Grouped board: scope joined for the group statement
  def self.group_scope(query, filters = nil)
    apply_filters(query.base_scope, filters).joins(query.joins_for_order_statement(query.group_by_statement))
  end

  # { [group_key, column_id] => count }
  def self.group_counts(query, type, filters = nil)
    group_scope(query, filters).reorder(nil).group(Arel.sql(group_expr(query)), Arel.sql(field(type))).count
  end

  # { group_key => one issue of the group } (used to label the group)
  def self.group_reps(query, filters = nil)
    ids = group_scope(query, filters).reorder(nil).group(Arel.sql(group_expr(query))).minimum('issues.id')
    issues = Issue.where(id: ids.values).index_by(&:id)
    ids.transform_values { |id| issues[id] }
  end

  # Returns [issues, has_more]. group_key: nil = not grouped, NIL_KEY = "no value" group
  def self.page(query, project, type, column_id, offset = 0, limit = PAGE, group_key: nil, filters: nil)
    cid = column_id.to_i
    scope = group_key.nil? ? apply_filters(query.base_scope, filters) : group_scope(query, filters)
    scope = scope.where(field(type) => (type == 'version' && cid.zero? ? nil : cid))
    if group_key == NIL_KEY
      scope = scope.where("#{group_expr(query)} IS NULL")
    elsif group_key
      scope = scope.where("#{group_expr(query)} = ?", group_key)
    end
    orders = []
    if project
      scope = scope.joins("LEFT JOIN board_card_positions bcp ON bcp.issue_id = issues.id " \
                          "AND bcp.status_id = #{cid} AND bcp.project_id = #{project.id.to_i} " \
                          "AND bcp.column_type = #{ActiveRecord::Base.connection.quote(type)}")
      orders << Arel.sql('COALESCE(bcp.position, 2147483647)')
    end
    orders.concat(Array(query.sort_clause))
    orders << Arel.sql('issues.id DESC')
    scope = scope.joins(query.joins_for_order_statement(orders.join(',')))
    rows = scope.includes(:assigned_to, :tracker, :priority, :category, :fixed_version, :parent)
                .reorder(*orders).offset(offset.to_i).limit(limit + 1).to_a
    [rows.first(limit), rows.size > limit]
  end
end
