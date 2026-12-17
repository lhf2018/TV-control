import { adjustSystemVolume, getSystemVolume } from '../electron/system/volume';

async function main(): Promise<void> {
  const before = await getSystemVolume();
  console.log('before', before);
  const up = await adjustSystemVolume(5);
  console.log('up', up);
  const down = await adjustSystemVolume(-5);
  console.log('restored', down);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
