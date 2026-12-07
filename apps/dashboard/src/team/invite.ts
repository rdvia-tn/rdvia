export interface InviteRef {
  businessId: string;
  invitationId: string;
  token: string;
}

/**
 * Invitation link. The secret token goes in the URL fragment (`#…`): browsers never send it to the server, so it
 * does not end up in Hosting logs or Referer headers.
 */
export function inviteLink(origin: string, ref: InviteRef): string {
  const params = new URLSearchParams({ b: ref.businessId, i: ref.invitationId, t: ref.token });
  return `${origin}/join#${params.toString()}`;
}

/** Parse the fragment of an invitation link, or null when a part is missing or malformed. */
export function parseInviteFragment(hash: string): InviteRef | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const businessId = params.get("b") ?? "";
  const invitationId = params.get("i") ?? "";
  const token = params.get("t") ?? "";
  const id = /^[A-Za-z0-9_-]{1,128}$/;
  if (!id.test(businessId) || !id.test(invitationId) || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) return null;
  return { businessId, invitationId, token };
}
