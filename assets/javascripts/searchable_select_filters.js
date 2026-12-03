// Extends Redmine core's query filter builder (app/assets/javascripts/application-legacy.js)
// to turn long <select> value lists (Project, Assigned to...) into the searchable
// combobox from searchable_select_controller.js, instead of a native scroll list.
//
// Implemented as a monkey-patch of window.buildFilterRow (same technique the
// `additionals` plugin uses for its own select2 integration) rather than editing
// Redmine core directly, so the feature stays fully self-contained in this plugin
// and keeps working wherever it is installed. Loaded as a classic script (not a
// module) so this plain assignment reaches the global `buildFilterRow`.
(function () {
  if (typeof window.buildFilterRow !== "function") return;

  var LIST_TYPES = [
    "list",
    "list_with_history",
    "list_optional",
    "list_optional_with_history",
    "list_status",
    "list_subprojects",
  ];
  var THRESHOLD = 8;

  var original = window.buildFilterRow;
  window.buildFilterRow = function (field, operator, values) {
    original(field, operator, values);

    var filterOptions = window.availableFilters && window.availableFilters[field];
    if (!filterOptions || LIST_TYPES.indexOf(filterOptions.type) === -1) return;
    var filterValues = filterOptions.values || [];
    if (filterValues.length <= THRESHOLD) return;

    var fieldId = field.replace(".", "_");
    var row = document.getElementById("tr_" + fieldId);
    if (!row) return;
    var select = row.querySelector(".values select.value");
    if (!select || select.dataset.controller === "searchable-select") return;

    select.multiple = true;
    select.setAttribute("data-controller", "searchable-select");
    select.setAttribute(
      "data-searchable-select-placeholder-value",
      window.pgaSearchLabel || "",
    );

    // The +/- multiselect toggle is redundant: the combobox always allows
    // picking several values by clicking them.
    var toggle = row.querySelector(".toggle-multiselect");
    if (toggle) toggle.style.display = "none";
  };
})();
