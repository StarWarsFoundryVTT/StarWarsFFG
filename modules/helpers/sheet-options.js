const { BooleanField, StringField } = foundry.data.fields;

export default class SheetOptions {
  constructor(data, html) {
    this.data = data;
    this.options = {};
    this.init(html);
  }

  register(id, option) {
    const config = { label: option.name, hint: option.hint };
    let field;
    if (option.type === "Boolean") {
      field = new BooleanField(config);
    } else if (option.type === "Array") {
      field = new StringField({ ...config, choices: { ...option.options }, required: true, blank: false, nullable: false });
    } else {
      field = new StringField(config);
    }

    this.options[id] = {
      field,
      name: "config." + id,
      default: option.default,
      type: option.type,
      classes: option.type === "Boolean" ? "inline" : "",
    };
  }

  prepareFields() {
    const config = this.data.object.flags.starwarsffg?.config;
    const fields = {};
    for (const [id, option] of Object.entries(this.options)) {
      const value = config?.[id] ?? option.default;
      fields[id] = { ...option, value: option.type === "String" ? _loc(value) : value };
    }
    return fields;
  }

  // Compare with the values shown when this dialog opened. Another dialog may have saved since.
  getChanges(form, fields) {
    const changes = {};
    for (const { name, value } of Object.values(fields)) {
      const control = form.elements.namedItem(name);
      if (!control) continue;
      const current = control.type === "checkbox" ? control.checked : control.value;
      const initial = control.type === "checkbox" ? value : String(value);
      if (current !== initial) changes[`flags.starwarsffg.${name}`] = current;
    }
    return changes;
  }

  registerMany(optionsArray) {
    for (const option of optionsArray) this.register(option.name, option.options);
  }

  unregister(id) {
    delete this.options[id];
  }

  clear() {
    this.options = {};
  }
}
