class CreateBoardWipLimits < ActiveRecord::Migration[7.2]
  def change
    create_table :board_wip_limits do |t|
      t.integer :project_id,  null: false
      t.string  :column_type, null: false, default: 'status'
      t.integer :column_id,   null: false
      t.integer :wip_limit,   null: false
    end
    add_index :board_wip_limits, [:project_id, :column_type, :column_id], unique: true, name: 'idx_board_wip_unique'
  end
end
