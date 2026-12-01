import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { RTL, THEME } from '../features';
import { REQUIRED_CHAT_CLASSES } from '../health';
import { TopLevelRule, classNames, properties, splitSelectors, topLevelRules, urls } from './css-rules';

const ROOT = path.join(__dirname, '..', '..');
/** Parts VS Code lays out in JS: the input part, its toolbars, the Monaco editors and the list. */
const JS_LAID_OUT = /\.(interactive-input-part|chat-input-[\w-]+|chat-editor-container|interactive-input-editor|monaco-editor|monaco-list|view-lines?)(?![\w-])/;
const read = (file: string): string => fs.readFileSync(path.join(ROOT, file), 'utf8');
const oneLine = (body: string): string => body.replace(/\s/g, '');
/**
 * Lines that hold right-to-left text, which Monaco marks dir="ltr", in the two
 * Monaco editors of the chat: the input editor and a question's free-text
 * answer box; and their text runs.
 */
const INPUT_LINES = [
  '.interactive-session .interactive-input-part .chat-editor-container .view-line[dir="ltr"]>span',
  '.interactive-session .chat-question-carousel-container .chat-question-answer-editor-input .view-line[dir="ltr"]>span',
];
const INPUT_RUNS = INPUT_LINES.map((line) => `${line}>span`);
/** The question carousel's free-text row, which mirrors by order alone (it holds a Monaco editor). */
const FREEFORM_ROW = '.interactive-session .chat-question-carousel-container .chat-question-input-container .chat-question-freeform';
/** Containers of a question's answer box (Monaco): none may turn right-to-left, or the editor inherits it. */
const ANSWER_BOX_ANCESTOR =
  /\.chat-question-(carousel-widget-container|carousel-container|carousel-content|body-scrollable|input-container|answers|list|freeform|answer-editor|answer-editor-input|footer-row)$/;
/** The question blocks that turn right-to-left as a whole. */
const QUESTION_BLOCKS = [
  'chat-question-title',
  'chat-question-carousel-message',
  'chat-question-message',
  'chat-question-detailed-message',
  'chat-question-description',
  'chat-question-list-item',
  'chat-question-summary-item',
];
/** A selector with every flat :is(...) list expanded, one selector per choice. */
function expandIs(selector: string): string[] {
  const list = /:is\(([^()]*)\)/.exec(selector);
  if (!list) {
    return [selector];
  }
  const [before, after] = [selector.slice(0, list.index), selector.slice(list.index + list[0].length)];
  return splitSelectors(list[1]).flatMap((choice) => expandIs(before + choice + after));
}
const isRuleFor = (rule: TopLevelRule, selectors: string[]): boolean =>
  JSON.stringify(splitSelectors(rule.prelude)) === JSON.stringify(selectors);

// Each suite reads its file in suiteSetup, so a missing file fails its tests
// instead of aborting the whole run while the suites are registered.
suite('copilot-rtl.css', () => {
  let css: string;
  let rules: TopLevelRule[];

  suiteSetup(() => {
    css = read(RTL.blocks.workbench.cssFile);
    rules = topLevelRules(css);
  });

  test('holds only the block body: no markers, no at-rules, !important only against Monaco\'s inline isolate', () => {
    assert.ok(!css.includes('bidi-copilot-'));
    assert.ok(rules.length > 0);
    assert.deepStrictEqual(rules.filter((r) => r.prelude.startsWith('@')), []);
    const important = rules.filter((r) => r.body.includes('!important'));
    assert.strictEqual(important.length, 1);
    assert.ok(isRuleFor(important[0], INPUT_RUNS), important[0].prelude);
    assert.strictEqual(oneLine(important[0].body), 'unicode-bidi:normal!important;');
  });

  test('every selector starts with .interactive-session', () => {
    for (const rule of rules) {
      for (const selector of splitSelectors(rule.prelude)) {
        assert.match(selector, /^\.interactive-session(?![\w-])/, `unscoped selector: ${selector}`);
      }
    }
  });

  test("declares only direction and list-marker properties, plus the input lines' stretch and the free-text row's order", () => {
    const allowed = new Set(['direction', 'text-align', 'unicode-bidi', 'list-style-position']);
    const stretch = new Set(['left', 'right', 'padding-right']);
    for (const rule of rules) {
      for (const property of properties(rule.body)) {
        const ok =
          allowed.has(property) ||
          (property === 'content' && rule.prelude.endsWith('::marker')) ||
          (stretch.has(property) && isRuleFor(rule, INPUT_LINES)) ||
          (property === 'flex-direction' && rule.prelude === FREEFORM_ROW);
        assert.ok(ok, `${property} in "${rule.prelude}"`);
      }
    }
  });

  test('of the parts VS Code lays out in JS, touches only input lines that hold right-to-left text', () => {
    for (const rule of rules) {
      for (const selector of splitSelectors(rule.prelude)) {
        if (JS_LAID_OUT.test(selector)) {
          assert.ok([...INPUT_LINES, ...INPUT_RUNS].includes(selector), selector);
        }
      }
    }
  });

  test('turns input lines that hold right-to-left text right-to-left, aligned right', () => {
    const line = rules.find((r) => isRuleFor(r, INPUT_LINES));
    assert.ok(line, 'no rule for the input lines');
    assert.strictEqual(oneLine(line.body), 'direction:rtl;text-align:start;left:0;right:0;padding-right:8px;');
    assert.ok(rules.some((r) => isRuleFor(r, INPUT_RUNS)), 'no rule for their text runs');
  });

  test('the guard expands :is() lists', () => {
    assert.deepStrictEqual(expandIs('.a :is(.b,.c) :is(p,li)'), ['.a .b p', '.a .b li', '.a .c p', '.a .c li']);
  });

  test("turns a question right-to-left as a whole, but never an ancestor of its answer box", () => {
    const question = rules.find(
      (r) => r.prelude.includes('.chat-question-list-item') && oneLine(r.body).includes('direction:rtl')
    );
    assert.ok(question, 'no RTL rule for the question carousel');
    const leaves = splitSelectors(question.prelude).flatMap(expandIs);
    assert.deepStrictEqual(
      leaves.map((leaf) => leaf.split(' ').pop()),
      QUESTION_BLOCKS.map((name) => `.${name}`)
    );
    for (const rule of rules.filter((r) => oneLine(r.body).includes('direction:rtl'))) {
      for (const selector of splitSelectors(rule.prelude).flatMap(expandIs)) {
        assert.doesNotMatch(selector, ANSWER_BOX_ANCESTOR, selector);
      }
    }
    // Inside a response, a question's paragraphs and its summary's answer label stay right-to-left,
    // although the rules for messages make paragraphs follow their first letter and labels LTR.
    const inResponse = rules.find((r) => r.prelude.includes('.chat-question-summary-item .chat-used-context-label'));
    assert.ok(inResponse, 'no rule keeping question paragraphs and summary labels right-to-left');
    assert.ok(inResponse.prelude.includes('.rendered-markdown :is(p,'), inResponse.prelude);
    assert.strictEqual(oneLine(inResponse.body), 'direction:rtl;text-align:start;unicode-bidi:normal;');
    const code = rules.find((r) => r.prelude === '.interactive-session .chat-question-carousel-container .rendered-markdown :is(code,pre,.chat-inline-anchor-widget)');
    assert.ok(code, 'no rule keeping code in a question LTR');
    assert.ok(oneLine(code.body).includes('direction:ltr'), code.body);
    const row = rules.find((r) => r.prelude === FREEFORM_ROW);
    assert.ok(row, 'no rule for the free-text row');
    assert.strictEqual(oneLine(row.body), 'flex-direction:row-reverse;');
  });

  test('turns message text right-to-left and keeps code and tool calls left-to-right', () => {
    const rtl = rules.find((r) => oneLine(r.body).includes('direction:rtl'));
    assert.ok(rtl, 'no RTL rule');
    assert.ok(splitSelectors(rtl.prelude).includes('.interactive-session .interactive-item-container .value .rendered-markdown'));
    const ltr = rules.find((r) => oneLine(r.body).includes('direction:ltr'));
    assert.ok(ltr, 'no LTR rule');
    for (const part of ['code', 'interactive-result-code-block', 'chat-tool-invocation-part', 'chat-terminal-content-part']) {
      assert.ok(ltr.prelude.includes(part), `${part} is not kept LTR`);
    }
  });
});

/** The chat view and the chat editor tab, in dark themes; not inline chat (.chat-widget) or quick chat. */
const THEME_SCOPE =
  '.monaco-workbench.vs-dark :is(.chat-viewpane,.editor-instance) .interactive-session:not(.chat-widget>.interactive-session)';
/** The input editor (Monaco), whose font, line height and width VS Code sets in JS. */
const INPUT_EDITOR = /\.(chat-editor-container|interactive-input-editor|monaco-editor|view-lines?|mtk1)(?![\w-])/;

suite('copilot-theme.css — rules', () => {
  let css: string;
  let rules: TopLevelRule[];

  suiteSetup(() => {
    css = read(THEME.blocks.workbench.cssFile);
    rules = topLevelRules(css);
  });

  test('holds only the block body: no markers, no !important', () => {
    assert.ok(!css.includes('bidi-copilot-'));
    assert.ok(!css.includes('!important'));
  });

  test('the only top-level at-rule is @font-face', () => {
    for (const rule of rules.filter((r) => r.prelude.startsWith('@'))) {
      assert.strictEqual(rule.prelude, '@font-face');
    }
  });

  test('every selector starts with the chat scope', () => {
    for (const rule of rules.filter((r) => !r.prelude.startsWith('@'))) {
      for (const selector of splitSelectors(rule.prelude)) {
        const rest = selector.slice(THEME_SCOPE.length);
        assert.ok(selector.startsWith(THEME_SCOPE) && /^($|[\s>:.[])/.test(rest), `unscoped selector: ${selector}`);
      }
    }
  });

  test('no direction, text-align or unicode-bidi declarations', () => {
    for (const rule of rules) {
      const bad = /(^|[;{\s])(direction|text-align|unicode-bidi)\s*:/i.exec(rule.body);
      assert.strictEqual(bad, null, `forbidden property in "${rule.prelude}"`);
    }
  });

  test('of the input editor, sets only the Hebrew font, on lines that hold right-to-left text', () => {
    const onEditor = rules.filter((r) => INPUT_EDITOR.test(r.prelude));
    assert.strictEqual(onEditor.length, 1);
    const [rule] = onEditor;
    assert.deepStrictEqual(splitSelectors(rule.prelude), [
      `${THEME_SCOPE} .chat-editor-container .view-line[dir="ltr"]>span>span`,
      `${THEME_SCOPE} .chat-question-answer-editor-input .view-line[dir="ltr"]>span>span`,
    ]);
    assert.deepStrictEqual(properties(rule.body), ['font-family']);
    // Latin letters must keep the system font VS Code measures, so Rubik comes after it.
    const fonts = rule.body;
    assert.ok(fonts.indexOf('-apple-system') < fonts.indexOf('"BiDi Rubik"'), rule.body);
    assert.ok(fonts.indexOf('system-ui') < fonts.indexOf('"BiDi Rubik"'), rule.body);
  });

  test('keeps the input box geometry VS Code computes: tokens only on the box, margins only on the part', () => {
    for (const rule of rules) {
      for (const selector of splitSelectors(rule.prelude)) {
        if (selector.endsWith('.chat-input-container')) {
          assert.ok(properties(rule.body).every((p) => p.startsWith('--')), rule.prelude);
        }
        if (selector.endsWith('.interactive-input-part')) {
          // Tokens are fine; margin-inline is the only real property (VS Code computes the rest).
          assert.deepStrictEqual(properties(rule.body).filter((p) => !p.startsWith('--')), ['margin-inline']);
        }
      }
    }
  });

  test("the input part stays at VS Code's 950px layout width, centered", () => {
    assert.ok(css.includes('margin-inline:max(12px,calc((100% - 926px) / 2));'));
  });
});

suite('copilot-theme.css — assets', () => {
  test('every url() points at a declared theme asset, and every asset is used', () => {
    const css = read(THEME.blocks.workbench.cssFile);
    assert.deepStrictEqual(urls(css).sort(), THEME.blocks.workbench.assets.map((a) => a.target).sort());
  });
});

suite('Copilot CSS — health check coverage', () => {
  test('REQUIRED_CHAT_CLASSES lists exactly the classes both files name', () => {
    const used = new Set<string>();
    for (const file of [THEME.blocks.workbench.cssFile, RTL.blocks.workbench.cssFile]) {
      for (const rule of topLevelRules(read(file)).filter((r) => !r.prelude.startsWith('@'))) {
        for (const name of classNames(rule.prelude)) {
          used.add(name);
        }
      }
    }
    assert.deepStrictEqual([...used].sort(), [...REQUIRED_CHAT_CLASSES].sort());
  });
});
