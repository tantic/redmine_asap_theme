class IssueRelationMapsController < ApplicationController
  helper :issues

  before_action :find_map_issue

  def show
    render_map
  end

  def create
    return head :forbidden unless User.current.allowed_to?(:manage_issue_relations, @project)

    relation = IssueRelation.new
    relation.issue_from = @issue
    relation.safe_attributes = { 'relation_type' => params[:relation_type].to_s, 'issue_to_id' => params[:issue_to_id].to_s }
    relation.init_journals(User.current)
    begin
      saved = relation.save
    rescue ActiveRecord::RecordNotUnique
      relation.errors.add :base, :taken
    end
    return render json: { errors: relation.errors.full_messages }, status: :unprocessable_entity unless saved

    render_map
  end

  def destroy
    relation = IssueRelation.find_by(id: params[:id])
    return head :not_found unless relation && [relation.issue_from_id, relation.issue_to_id].include?(@issue.id)
    return head :forbidden unless relation.deletable?

    relation.init_journals(User.current)
    relation.destroy
    render_map
  end

  private

  def find_map_issue
    @issue = Issue.visible.find(params[:issue_id])
    @project = @issue.project
  rescue ActiveRecord::RecordNotFound
    render_404
  end

  def render_map
    @issue.reload
    render partial: 'issues/relation_map', locals: { issue: @issue }, layout: false
  end
end
