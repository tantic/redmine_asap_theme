(async function () {
  while (typeof Stimulus === 'undefined') {
    await new Promise(resolve => setTimeout(resolve, 100));
  }

  const { Controller } = await import('@hotwired/stimulus');

  // Turns a big <select> (e.g. project filter with thousands of entries) into a
  // searchable combobox. The native <select> stays in the DOM (hidden) and remains
  // the source of truth for value/selected state, so existing code that reads/writes
  // it (filter enable/disable, multi-select toggle, form submit) keeps working.
  //
  // The dropdown menu is appended to <body> and positioned with `fixed` coordinates
  // instead of living inside .ss-wrap, so it isn't clipped by ancestors using
  // overflow:hidden (rounded cards, scrollable panels, etc).
  Stimulus.register("searchable-select", class extends Controller {
    static values = { placeholder: String };

    connect() {
      if (this.element.dataset.searchableSelectReady) return;
      this.element.dataset.searchableSelectReady = "1";
      this.element.classList.add("ss-native");

      this.wrap = document.createElement("div");
      this.wrap.className = "ss-wrap";
      this.element.insertAdjacentElement("afterend", this.wrap);

      this.chips = document.createElement("div");
      this.chips.className = "ss-chips";
      this.wrap.appendChild(this.chips);

      this.input = document.createElement("input");
      this.input.type = "text";
      this.input.className = "ss-input";
      this.input.autocomplete = "off";
      this.wrap.appendChild(this.input);

      this.menu = document.createElement("div");
      this.menu.className = "ss-menu";
      this.menu.hidden = true;
      document.body.appendChild(this.menu);

      this.input.addEventListener("focus", () => this.open());
      this.input.addEventListener("input", () => this.render());
      this._onDocClick = (e) => {
        if (!this.wrap.contains(e.target) && !this.menu.contains(e.target)) this.close();
      };
      this._onReposition = () => this.reposition();
      document.addEventListener("click", this._onDocClick);

      this.renderChips();
    }

    disconnect() {
      document.removeEventListener("click", this._onDocClick);
      window.removeEventListener("scroll", this._onReposition, true);
      window.removeEventListener("resize", this._onReposition);
      this.wrap?.remove();
      this.menu?.remove();
    }

    open() {
      this.menu.hidden = false;
      this.reposition();
      window.addEventListener("scroll", this._onReposition, true);
      window.addEventListener("resize", this._onReposition);
      this.render();
    }

    close() {
      this.menu.hidden = true;
      window.removeEventListener("scroll", this._onReposition, true);
      window.removeEventListener("resize", this._onReposition);
    }

    reposition() {
      const rect = this.input.getBoundingClientRect();
      this.menu.style.left = `${rect.left}px`;
      this.menu.style.top = `${rect.bottom + 4}px`;
      this.menu.style.width = `${rect.width}px`;
    }

    render() {
      const term = this.input.value.trim().toLowerCase();
      this.menu.innerHTML = "";
      let shown = 0;
      Array.from(this.element.options).forEach((opt) => {
        if (term && !opt.text.toLowerCase().includes(term)) return;
        shown++;
        const item = document.createElement("div");
        item.className = "ss-option" + (opt.selected ? " is-selected" : "");
        item.textContent = opt.text;
        item.addEventListener("mousedown", (e) => {
          e.preventDefault();
          this.pick(opt);
        });
        this.menu.appendChild(item);
      });
      if (!shown) {
        const empty = document.createElement("div");
        empty.className = "ss-empty";
        empty.textContent = "—";
        this.menu.appendChild(empty);
      }
    }

    pick(opt) {
      if (this.element.multiple) {
        opt.selected = !opt.selected;
      } else {
        Array.from(this.element.options).forEach((o) => (o.selected = false));
        opt.selected = true;
        this.close();
      }
      this.element.dispatchEvent(new Event("change", { bubbles: true }));
      this.renderChips();
      this.render();
    }

    remove(opt) {
      opt.selected = false;
      this.element.dispatchEvent(new Event("change", { bubbles: true }));
      this.renderChips();
      this.render();
    }

    renderChips() {
      const selected = Array.from(this.element.options).filter((o) => o.selected);
      this.chips.innerHTML = "";
      selected.forEach((opt) => {
        const chip = document.createElement("span");
        chip.className = "ss-chip";

        const label = document.createElement("span");
        label.textContent = opt.text;
        chip.appendChild(label);

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "ss-chip-remove";
        remove.textContent = "×";
        remove.addEventListener("mousedown", (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.remove(opt);
        });
        chip.appendChild(remove);

        this.chips.appendChild(chip);
      });
      this.input.value = "";
      this.input.placeholder = selected.length ? "" : (this.placeholderValue || "");
    }
  });
})();
