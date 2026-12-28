/** Validate an external page origin. Extension origins are handled by the caller. */
export const isPageOriginator = (originator: string, origin: string, admin: string): boolean => {
  const { host, hostname } = new URL(origin);
  return originator === host && hostname !== admin;
};
