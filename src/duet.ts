import { PopToRootType, showHUD } from "@raycast/api";
import { runAppleScript } from "@raycast/utils";

const BUNDLE_ID = "com.anthropic.aibo.macOS";

// Duet が起動していない場合は、起動して入力欄が現れるまで待つため長めに取る。
const TIMEOUT_MS = 40_000;

// Duet には本文を受け取って送信する公開 API がないため、アクセシビリティ API で入力欄に書き込み、
// 送信ボタンを押す。Return キーを送らないのは、Duet の設定によって改行になりうるのと、
// 別のアプリに届く恐れがあるため。
//
// macOS のサービス「New Claude Duet Message With Selection」でも本文は渡せるが、
// 入力欄に反映されるまでの時間が読めず（数十秒かかることもある）、送信までは自動化できなかった。
const SCRIPT = `
ObjC.import("AppKit");
ObjC.import("ApplicationServices");

function attribute(element, name) {
  const ref = Ref();
  const error = $.AXUIElementCopyAttributeValue(element, $(name), ref);
  return error === 0 ? ObjC.castRefToObject(ref[0]) : null;
}

function value(element, name) {
  const object = attribute(element, name);
  return object ? ObjC.unwrap(object) : null;
}

function waitFor(seconds, check) {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    const result = check();
    if (result) return result;
    if (Date.now() > deadline) return null;
    delay(0.2);
  }
}

function find(element, depth, matches) {
  if (matches(element)) return element;
  // Web 表示の中は要素が多く、探しているものもないので調べない。
  if (depth === 0 || value(element, "AXRole") === "AXWebArea") return null;
  const children = attribute(element, "AXChildren");
  for (let i = 0; children && i < children.count; i++) {
    const found = find(children.objectAtIndex(i), depth - 1, matches);
    if (found) return found;
  }
  return null;
}

// Duet が別のデスクトップにあると AXWindows は空になるが、AXMainWindow からは届く。
function mainWindow(app) {
  const windows = attribute(app, "AXWindows");
  const candidates = [attribute(app, "AXMainWindow"), attribute(app, "AXFocusedWindow")];
  for (let i = 0; windows && i < windows.count; i++) candidates.push(windows.objectAtIndex(i));
  return candidates.find((window) => window && value(window, "AXIdentifier") === "main") || null;
}

// 入力欄は横のパネルや別ウィンドウにもあるため、メインウィンドウの最初のものに決める。
function mainChatInput(bundleId) {
  const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(bundleId);
  if (apps.count == 0) return null;
  const window = mainWindow($.AXUIElementCreateApplication(apps.objectAtIndex(0).processIdentifier));
  const isChatInput = (e) => value(e, "AXRole") === "AXTextArea" && value(e, "AXIdentifier") === "chat-input";
  return window && find(window, 30, isChatInput);
}

// 作業中のアプリから切り替わらないよう、前面に出さずに開く。
function openInBackground(bundleId) {
  const app = Application.currentApplication();
  app.includeStandardAdditions = true;
  app.doShellScript("/usr/bin/open -g -b " + bundleId);
}

function text(input) {
  return String(value(input, "AXValue") || "");
}

// 入力欄に近い親から順に探し、別の入力欄の送信ボタンを拾わないようにする。
function enabledSendButton(input) {
  let ancestor = input;
  for (let i = 0; i < 4; i++) {
    ancestor = attribute(ancestor, "AXParent");
    if (!ancestor) return null;
    const isSend = (e) => value(e, "AXRole") === "AXButton" && value(e, "AXIdentifier") === "Send";
    const button = find(ancestor, 6, isSend);
    if (button) return value(button, "AXEnabled") ? button : null;
  }
  return null;
}

function run(argv) {
  const bundleId = argv[0];
  const message = argv[1];

  // 権限がなければ macOS の許可ダイアログを出す。
  if (!$.AXIsProcessTrustedWithOptions($({ AXTrustedCheckOptionPrompt: true }))) return "no-permission";

  let input = mainChatInput(bundleId);
  if (!input) {
    openInBackground(bundleId);
    input = waitFor(20, () => mainChatInput(bundleId));
  }
  if (!input) return "no-input";

  // 書きかけの下書きを消したり、一緒に送ったりしない。
  if (text(input).trim() !== "") return "has-draft";

  $.AXUIElementSetAttributeValue(input, $("AXValue"), $(message));
  const button = waitFor(3, () => (text(input) === message ? enabledSendButton(input) : null));
  if (!button) return "not-sent";

  $.AXUIElementPerformAction(button, $("AXPress"));
  const sent = waitFor(5, () => {
    const current = mainChatInput(bundleId);
    return current && text(current).trim() === "";
  });
  return sent ? "sent" : "unconfirmed";
}
`;

const RESULT_MESSAGES = {
  sent: "Claude Duet に送信しました",
  "no-permission": "未送信：Raycast にアクセシビリティを許可してから、もう一度実行してください",
  "no-input": "未送信：Claude Duet の入力欄が見つかりませんでした",
  "has-draft": "未送信：Claude Duet の入力欄に書きかけの下書きがあります",
  "not-sent": "未送信：送信ボタンを押せませんでした。本文は Claude Duet の入力欄にあります",
  unconfirmed: "送信できたか確認できませんでした。Claude Duet を確認してください",
};

function isKnownResult(result: string): result is keyof typeof RESULT_MESSAGES {
  return result in RESULT_MESSAGES;
}

/** Claude Duet で開いているチャットに本文を送信し、結果を HUD で知らせる。 */
export async function sendToDuet(message: string): Promise<void> {
  // 入力欄の中身と照合するため、前後の空白と改行コードを揃えておく。
  const body = message.replace(/\r\n?/g, "\n").trim();
  if (!body) {
    throw new Error("メッセージが空です。");
  }

  const result = await runAppleScript(SCRIPT, [BUNDLE_ID, body], {
    language: "JavaScript",
    timeout: TIMEOUT_MS,
  });
  if (!isKnownResult(result)) {
    throw new Error(`想定外の結果です: ${result}`);
  }

  // 送信を確認できなかったときは、フォームの本文を失わないように画面を戻さない。
  await showHUD(RESULT_MESSAGES[result], {
    clearRootSearch: result === "sent",
    popToRootType: result === "sent" ? PopToRootType.Immediate : PopToRootType.Suspended,
  });
}
