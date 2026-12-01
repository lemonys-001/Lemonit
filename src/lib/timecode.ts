/**
 * Timecode parsing for "go to time".
 *   mm:ss          -> minutes:seconds
 *   mm:ss:ff       -> minutes:seconds:frames
 *   hh:mm:ss:ff    -> full timecode
 *   12.5 / 12.5s   -> plain seconds
 *   90f            -> a frame count
 */
export function parseTimecode(input: string, fps: number): number | null {
  const str = input.trim().toLowerCase();
  if (!str) return null;
  if (/^\d+(\.\d+)?f$/.test(str)) return parseFloat(str) / fps;
  if (/^\d+(\.\d+)?s?$/.test(str)) return parseFloat(str);
  const parts = str.split(':').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 4 || parts.some((p) => p === '' || !/^\d+(\.\d+)?$/.test(p))) return null;
  const nums = parts.map(Number);
  let secs = 0;
  if (nums.length === 2) secs = nums[0] * 60 + nums[1];
  else if (nums.length === 3) secs = nums[0] * 60 + nums[1] + nums[2] / fps;
  else secs = nums[0] * 3600 + nums[1] * 60 + nums[2] + nums[3] / fps;
  return secs;
}
