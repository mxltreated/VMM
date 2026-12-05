export interface ParsedP2pInvite {
  roomCode: string | null;
  modpackCode: string | null;
}

export function parseP2pInviteInput(raw: string): ParsedP2pInvite {
  const roomMatch = raw.match(/vmm-p2p:[A-Za-z0-9_-]+/);
  const packMatch = raw.match(/vmm1:[A-Za-z0-9_-]+/);
  return {
    roomCode: roomMatch ? roomMatch[0] : null,
    modpackCode: packMatch ? packMatch[0] : null,
  };
}
