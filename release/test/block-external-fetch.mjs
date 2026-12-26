// Preload only in node:test. Individual tests can still supply their own fetch fixtures.
const localFetch=globalThis.fetch;
globalThis.fetch=async (input,...rest)=>{
  const url=new URL(input?.url||input);
  if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)){
    process.exitCode=1;
    throw new Error('External request blocked in a local test. Supply a fetch fixture.');
  }
  return localFetch(input,...rest);
};
