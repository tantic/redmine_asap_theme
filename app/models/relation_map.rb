# Data of the graphical relation view of an issue: what it waits for, what it unblocks, the rest
class RelationMap
  # relation type, as seen from the current issue
  WAITS    = %w[blocked follows].freeze
  UNBLOCKS = %w[blocks precedes].freeze

  Link = Struct.new(:relation, :issue, :type, keyword_init: true) do
    def label
      I18n.t(IssueRelation::TYPES[relation.relation_type]&.fetch(relation.issue_from_id == issue.id ? :sym_name : :name) || :label_relates_to)
    end
  end

  attr_reader :issue, :waits, :unblocks, :others

  def initialize(issue, user = User.current)
    @issue = issue
    @user = user
    links = issue.relations.filter_map do |r|
      other = r.other_issue(issue)
      next unless other && other.visible?(user)

      Link.new(relation: r, issue: other, type: r.relation_type_for(issue))
    end
    # open ones first
    links = links.sort_by { |l| [l.issue.closed? ? 1 : 0, l.issue.id] }
    @waits    = links.select { |l| WAITS.include?(l.type) }
    @unblocks = links.select { |l| UNBLOCKS.include?(l.type) }
    @others   = links - @waits - @unblocks
  end

  def parent
    p = issue.parent
    p if p&.visible?(@user)
  end

  def children
    @children ||= issue.children.visible(@user).includes(:tracker, :status).to_a
  end

  def blockers
    return [] if issue.closed?

    waits.select { |l| l.type == 'blocked' && !l.issue.closed? }.map(&:issue)
  end

  def can_relate?
    @user.allowed_to?(:manage_issue_relations, issue.project)
  end

  def can_set_parent?
    issue.attributes_editable?(@user) && issue.safe_attribute?('parent_issue_id', @user)
  end

  def can_add_subtask?
    @user.allowed_to?(:manage_subtasks, issue.project) && @user.allowed_to?(:add_issues, issue.project)
  end
end
