class BoardWipLimit < ActiveRecord::Base
  belongs_to :project

  def self.for(project, type)
    return {} unless project
    where(project_id: project.id, column_type: type).index_by(&:column_id).transform_values(&:wip_limit)
  end
end
