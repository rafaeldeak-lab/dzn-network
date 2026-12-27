import { handleConversations } from "../../_lib/dzn-conversations";
import type { PagesFunction } from "../../_lib/types";

export const onRequest: PagesFunction = ({request, env}) => handleConversations(request, env);
