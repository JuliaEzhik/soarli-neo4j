/** Official Exode mascot. Asset is served same-origin (CDN CORS is locked). */
export function SoarliMascot({ size = 200 }: { size?: number }) {
  return <exode-mascot mascot="ip-2005" src="/mascots/ip-2005.bexode" style={{ width: size }} />;
}
