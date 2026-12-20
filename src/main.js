const { Plugin, PluginSettingTab, Setting, Notice, editorInfoField, getLanguage } = require('obsidian');
const { blockDrag } = require('./editor/block-drag');
const { registerCursorHistory } = require('./editor/cursor-history');
const { todoExtension } = require('./editor/todo');
const { quoteExtension } = require('./editor/quote');
const { mixedSpacing } = require('./editor/mixed-spacing');

const options = [
  ['todo', '自动创建待办', '输入 [] 或 【】 后按空格，生成待办。', 'Create tasks', 'Press Space after [] or 【】 to create a task.'],
  ['quote', '快速输入引用', '在行首输入 > 或 》 后按空格，生成引用。', 'Start quotes', 'Press Space after > or 》 at the start of a line.'],
  ['spacing', '中英文自动间距', '输入时在汉字和英文字母之间加空格，粘贴时保留原文。', 'Space Chinese and English text', 'Add spaces as you type. Pasted text stays unchanged.'],
  ['drag', '拖动文本块', '拖动左侧手柄，调整段落、列表或标题的位置。', 'Drag blocks', 'Move paragraphs, list items and headings using the handle on the left.'],
  ['history', '光标历史导航', '用「光标后退」和「光标前进」跨笔记跳转。关闭会清空位置记录。', 'Cursor history', 'Jump between edits across notes. Turning this off clears the history.']
];
const chinese = () => typeof getLanguage !== 'function' || getLanguage().startsWith('zh');

class EditorSettings extends PluginSettingTab {
  constructor(plugin) {
    super(plugin.app, plugin);
    this.owner = plugin;
  }

  getSettingDefinitions() {
    const owner = this.owner;
    return options.map(([key, zh, hint, en, help]) => ({
      name: chinese() ? zh : en, desc: chinese() ? hint : help,
      render: row => {
        row.addToggle(toggle => toggle.setValue(owner.preferences[key]).onChange(async value => {
          toggle.setDisabled(true);
          try { await owner.changeOption(key, value); }
          catch {
            toggle.setValue(owner.preferences[key]);
            new Notice(chinese() ? '设置未能保存，请重试。' : 'Could not save the setting. Try again.');
          } finally { toggle.setDisabled(false); }
        }));
      }
    }));
  }

  // Fallback for Obsidian versions before 1.13.
  display() {
    this.containerEl.empty();
    for (const item of this.getSettingDefinitions()) {
      item.render(new Setting(this.containerEl).setName(item.name).setDesc(item.desc));
    }
  }
}

module.exports = class Hidamari extends Plugin {
  async onload() {
    this.data = await this.loadData() ?? {};
    this.preferences = Object.fromEntries(options.map(([key]) => [key, this.data.editor?.[key] !== false]));
    this.pending = Promise.resolve();
    this.register(() => { this.stopped = true; });
    const isMarkdown = state => state.field(editorInfoField, false)?.file?.extension === 'md';
    this.features = {
      quote: quoteExtension(isMarkdown),
      spacing: mixedSpacing(isMarkdown),
      drag: blockDrag(this.app.metadataCache, isMarkdown)
    };
    this.extensions = [];
    this.configure = () => {
      const { todo, quote, spacing, drag } = this.preferences;
      this.extensions.length = 0;
      if (todo || quote) this.extensions.push(todoExtension(isMarkdown, todo, quote));
      if (quote) this.extensions.push(this.features.quote);
      if (spacing) this.extensions.push(this.features.spacing);
      if (drag) this.extensions.push(this.features.drag);
    };
    this.configure();
    this.registerEditorExtension(this.extensions);
    this.setHistory = registerCursorHistory(this, this.preferences.history);
    this.addSettingTab(new EditorSettings(this));
  }

  changeOption(key, value) {
    const job = this.pending.then(async () => {
      if (this.stopped || this.preferences[key] === value) return;
      const editor = { ...this.preferences, [key]: value };
      const data = { ...this.data, editor };
      await this.saveData(data);
      this.data = data;
      this.preferences = editor;
      if (this.stopped) return;
      if (key === 'history') this.setHistory(value);
      else {
        this.configure();
        this.app.workspace.updateOptions();
      }
    });
    this.pending = job.catch(() => {});
    return job;
  }
};
