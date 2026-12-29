import { handlePushDevice } from "../../_lib/dzn-comms-push";
import type { PagesFunction } from "../../_lib/types";

export const onRequest: PagesFunction = ({ request, env }) => handlePushDevice(request, env);
