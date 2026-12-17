import { Action, ActionPanel, Form, Icon, LaunchProps } from "@raycast/api";
import { FormValidation, showFailureToast, useForm } from "@raycast/utils";
import { sendToDuet } from "./duet";

interface FormValues {
  message: string;
}

export default function Command(props: LaunchProps<{ draftValues: FormValues }>) {
  const { handleSubmit, itemProps } = useForm<FormValues>({
    initialValues: { message: props.draftValues?.message ?? props.fallbackText ?? "" },
    validation: { message: FormValidation.Required },
    async onSubmit({ message }) {
      try {
        await sendToDuet(message);
      } catch (error) {
        await showFailureToast(error, { title: "Claude Duet に送信できませんでした" });
      }
    },
  });

  return (
    <Form
      enableDrafts
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Claude Duet に送信" icon={Icon.Message} onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.TextArea title="メッセージ" placeholder="Claude Duet に伝えたいこと" {...itemProps.message} />
    </Form>
  );
}
