# Inline edit of one issue field with the same rules as the standard form
# (permissions, workflow, read-only and disabled fields).
module AsapInlineIssueUpdate
  # Assigns the value and returns true, or returns false when the user may not set it.
  # safe_attributes= alone silently ignores a refused field, hence the explicit checks.
  def self.assign(issue, field, value)
    if field.start_with?('cf_')
      id = field.delete_prefix('cf_')
      return false unless issue.safe_attribute?('custom_field_values') &&
                          issue.editable_custom_field_values.any? { |v| v.custom_field_id.to_s == id }

      issue.safe_attributes = { 'custom_field_values' => { id => value } }
    else
      return false unless issue.safe_attribute?(field)
      return false if field == 'status_id' && issue.new_statuses_allowed_to.none? { |s| s.id.to_s == value.to_s }
      return false if field == 'tracker_id' && issue.allowed_target_trackers.none? { |t| t.id.to_s == value.to_s }

      issue.safe_attributes = { field => value.to_s }
    end
    true
  end
end
