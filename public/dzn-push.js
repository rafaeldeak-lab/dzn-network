// Push and click events only. DZN pages and private APIs always use the network.
function mentionLink(value) {
  if (typeof value?.slug !== "string" || !/^(global-chat|(?:dm|group)-[a-f0-9-]{36})$/.test(value.slug) ||
      typeof value.id !== "string" || !/^[\w-]{1,120}$/.test(value.id)) return null;
  return "/community#" + value.slug + "/mention/" + value.id;
}

self.addEventListener("push", event => {
  let data;
  try { data = event.data.json(); } catch { return; }
  if (!mentionLink(data)) return;
  event.waitUntil(self.registration.showNotification("DZN Comms", {
    body: "You were mentioned. Tap to see the message.",
    icon: "/dzn-192.png",
    tag: "mention-" + data.id,
    data: { slug: data.slug, id: data.id },
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const link = mentionLink(event.notification.data);
  if (link) event.waitUntil(openMention(link));
});

async function openMention(link) {
  const url = new URL(link, self.location.origin).href;
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of windows) {
    const current = new URL(client.url);
    if (current.origin !== self.location.origin || !/^\/community\/?$/.test(current.pathname)) continue;
    try {
      // A hash-only change in the current chat keeps any unsent draft.
      await client.focus();
      const channel = new MessageChannel();
      const handled = new Promise(resolve => {
        const timer = setTimeout(() => resolve(false), 800);
        channel.port1.onmessage = () => { clearTimeout(timer); resolve(true); };
      });
      client.postMessage({ type: "dzn-open-mention", hash: new URL(url).hash }, [channel.port2]);
      if (await handled) return;
      await client.navigate(url);
      return;
    } catch { break; }
  }
  await self.clients.openWindow(url);
}
