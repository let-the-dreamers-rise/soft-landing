/** Display names for the rescuer and liquidator agents (their ENS names under softlanding.eth on Sepolia). */
const NAMES: Record<string, string> = {
  '0x56cbdf1fe16062551860c3589b7257cd1bf587f5': 'undercutter.rescuers',
  '0x678f17519f4f0c1bfd3782001ae993424914b563': 'patient.rescuers',
  '0x72fb6362dc99774e1dd316dc7696c357f316630e': 'volatility-hunter.rescuers',
  '0x2247e4275cb5f46bc70e86bc2181e6e006f80857': 'deep-discount.liquidators',
  '0x3addc18d1e728a2f4d5009361cda4668b0e412ab': 'quick-close.liquidators',
};

export function agentName(address: string): string {
  return NAMES[address.toLowerCase()] ?? `agent ${address.slice(0, 6)}…${address.slice(-4)}`;
}
