import { LaunchProps } from "@raycast/api";
import { showFailureToast } from "@raycast/utils";
import { sendToDuet } from "./duet";

export default async function Command(props: LaunchProps<{ arguments: Arguments.QuickMessage }>) {
  try {
    // フォールバックコマンドとして起動されたときは、検索欄の文字列が fallbackText に入る。
    await sendToDuet(props.arguments.message || props.fallbackText || "");
  } catch (error) {
    await showFailureToast(error, { title: "Claude Duet に送信できませんでした" });
  }
}
