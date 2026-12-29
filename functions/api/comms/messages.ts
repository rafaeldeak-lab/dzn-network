import { handleDznCommsSend } from "../../_lib/dzn-comms-live";
import { deliverMentions } from "../../_lib/dzn-comms-push";
import type { PagesFunction } from "../../_lib/types";

export const onRequest: PagesFunction = ({ request, env, waitUntil }) =>
  handleDznCommsSend(request, env, id => {
    if (env.DZN_COMMS_PUSH_SECRET) {
      waitUntil(deliverMentions(request, env, id).catch(() => console.warn("Comms push unavailable")));
    }
  });
