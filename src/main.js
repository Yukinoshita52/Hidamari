const { Platform, Plugin, PluginSettingTab, Setting, Notice, editorInfoField, getLanguage } = require('obsidian');
const { blockDrag } = require('./editor/block-drag');
const { registerCursorHistory } = require('./editor/cursor-history');
const { todoExtension } = require('./editor/todo');
const { quoteExtension } = require('./editor/quote');
const { mixedSpacing } = require('./editor/mixed-spacing');

const { registerLayout, gaps, widths } = require('./editor/layout');
const { imageControls } = require('./editor/images');

const { registerPhotos } = require('./editor/photo-picker');
const { mobileScroll } = require('./editor/scroll');

const { registerDiary } = require('./diary/composer');

const { isPhone, enabled } = require('./diary/phone');

const options = [
  ['todo', '自动创建待办', '输入 [] 或 【】 后按空格，生成待办。', 'Create tasks', 'Press Space after [] or 【】 to create a task.'],
  ['quote', '快速输入引用', '在行首输入 > 或 》 后按空格，生成引用。', 'Start quotes', 'Press Space after > or 》 at the start of a line.'],
  ['spacing', '中英文自动间距', '输入时在汉字和英文字母之间加空格，粘贴时保留原文。', 'Space Chinese and English text', 'Add spaces as you type. Pasted text stays unchanged.'],
  ['drag', '拖动文本块', '拖动左侧手柄，调整段落、列表或标题的位置。', 'Drag blocks', 'Move paragraphs, list items and headings using the handle on the left.'],
  ['history', '光标历史导航', '用「光标后退」和「光标前进」跨笔记跳转。关闭会清空位置记录。', 'Cursor history', 'Jump between edits across notes. Turning this off clears the history.'],
  ['smoothScroll', '移动端滚动优化', '提前渲染短图文笔记，减少快速滑动时的空白。', 'Mobile scrolling', 'Render short photo notes ahead of time to reduce gaps when scrolling.'],
  ['paragraphs', '段落间距', '在连续的正文行之间留白，自动折行不受影响。', 'Paragraph spacing', 'Space consecutive lines of prose without affecting wrapped text.'],
  ['gap', '额外间距', '以当前正文字号为单位。', 'Extra spacing', 'Relative to the text size.', gaps, '0.5', 'em'],
  ['reading', '阅读模式段落间距', '在阅读模式下也为单次换行增加间距。', 'Space lines in reading view', 'Apply spacing to single line breaks in reading view.'],
  ['images', '图片大小调节', '实时预览中轻点图片选择大小，点续写在图片下方输入。', 'Resize images', 'Tap an image in Live Preview to resize it or write below it.'],
  ['width', '图片默认宽度', '限制未指定尺寸的图片宽度，包括已有图片。', 'Default image width', 'Limit unsized images, including existing ones, to a share of the text width.', widths, '50', '%'],
  ['handles', '图片缩放手柄', '左右拖动图片右侧的手柄调整大小。', 'Image resize handle', 'Drag the handle on the right edge of an image.'],
  ['constrain', '限制图片最大宽度', '防止已指定尺寸的图片超出正文。', 'Fit to text width', 'Keep sized images within the text area.']
];
const chinese = () => typeof getLanguage !== 'function' || getLanguage().startsWith('zh');

class EditorSettings extends PluginSettingTab {
  constructor(plugin) {
    super(plugin.app, plugin);
    this.owner = plugin;
  }

  getSettingDefinitions() {
    const owner = this.owner;
    const rows = options.map(([key, zh, hint, en, help, choices, , unit]) => ({
      name: chinese() ? zh : en, desc: chinese() ? hint : help,
      render: row => {
        const setup = control => {
          if (choices) for (const item of choices) control.addOption(item, item + unit);
          control.setValue(owner.preferences[key]).onChange(async value => {
            control.setDisabled(true);
            try { await owner.changeOption(key, value); }
            catch {
              control.setValue(owner.preferences[key]);
              new Notice(chinese() ? '设置未能保存，请重试。' : 'Could not save the setting. Try again.');
            } finally { control.setDisabled(false); }
          });
        };
        if (choices) row.addDropdown(setup);
        else row.addToggle(setup);
      }
    }));
    if (isPhone() && owner.app.saveLocalStorage) rows.unshift({
      name: chinese() ? 'iPhone 日记首页' : 'Diary home on iPhone',
      desc: chinese() ? '在本机打开仓库时进入日记，并在普通笔记中显示快捷入口。' :
        'Start in your diary and show a shortcut in notes on this device.',
      render: row => row.addToggle(toggle => toggle.setValue(enabled(owner.app)).onChange(value => {
        try { owner.phonePreference(value); }
        catch { toggle.setValue(enabled(owner.app)); new Notice(chinese() ? '设置未能保存。' : 'Setting could not be saved.'); }
      }))
    });
    return rows;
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
    this.preferences = Object.fromEntries(options.map(([key, , , , , choices, fallback]) => {
      const saved = this.data.editor?.[key];
      if (!choices) return [key, saved !== false];
      return [key, choices.includes(saved) ? saved : fallback];
    }));
    this.layout = registerLayout(this);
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
      const { todo, quote, spacing, drag, images, handles } = this.preferences;
      this.layout(this.preferences);
      this.extensions.length = 0;
      if (todo || quote) this.extensions.push(todoExtension(isMarkdown, todo, quote));
      if (quote) this.extensions.push(this.features.quote);
      if (spacing) this.extensions.push(this.features.spacing);
      if (Platform.isMobile && this.preferences.smoothScroll) this.extensions.push(mobileScroll(isMarkdown));
      if (drag) this.extensions.push(this.features.drag);
      if (images) this.extensions.push(imageControls(isMarkdown, handles, chinese()));
    };
    this.configure();
    this.registerEditorExtension(this.extensions);
    this.setHistory = registerCursorHistory(this, this.preferences.history);
    registerPhotos(this, chinese());
    registerDiary(this, chinese());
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
