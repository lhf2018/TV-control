export interface LanInterface {
  name: string;
  address: string;
  cidr?: string;
  mac?: string;
}

export function parseIPv4(input: string): number[] | null {
  const clean = input.replace(/^::ffff:/i, '');
  const parts = clean.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((part) => Number(part));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

export function isIPv4(input: string): boolean {
  return parseIPv4(input) !== null;
}

export function isPrivateAddress(input: string): boolean {
  if (input === '::1') return true;
  const nums = parseIPv4(input);
  if (!nums) return false;
  const [a, b] = nums;
  if (a === 127 || a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

export function isLoopback(input: string): boolean {
  if (input === '::1') return true;
  const nums = parseIPv4(input);
  return Boolean(nums && nums[0] === 127);
}

export function subnetBroadcast(cidr: string | undefined): string | null {
  if (!cidr || !cidr.includes('/')) return null;
  const [ip, bitsText] = cidr.split('/');
  const bits = Number(bitsText);
  const nums = parseIPv4(ip);
  if (!nums || !Number.isInteger(bits) || bits < 1 || bits > 30) return null;
  const ipInt = (((nums[0] << 24) | (nums[1] << 16) | (nums[2] << 8) | nums[3]) >>> 0);
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  const broadcast = ((ipInt & mask) | (~mask >>> 0)) >>> 0;
  return [
    (broadcast >>> 24) & 255,
    (broadcast >>> 16) & 255,
    (broadcast >>> 8) & 255,
    broadcast & 255
  ].join('.');
}
