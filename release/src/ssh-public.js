export async function sshFingerprint(publicKey){
  if(typeof publicKey!=='string'||publicKey.length>1024||/[\r\n\x00-\x1f]/.test(publicKey))return null;
  const match=/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com) +([A-Za-z0-9+/]{20,800}={0,2})(?: +[A-Za-z0-9._@-]{1,128})?$/.exec(publicKey.trim());
  if(!match)return null;
  const [,type,base64]=match;
  try{
    const blob=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
    const view=new DataView(blob.buffer);
    let offset=0;
    function read(){
      const length=view.getUint32(offset);
      offset+=4;
      if(!length||offset+length>blob.length)throw new Error('Invalid SSH field');
      const field=blob.subarray(offset,offset+length);
      offset+=length;
      return field;
    }
    if(String.fromCharCode(...read())!==type)return null;
    if(type.includes('ed25519')){
      if(read().length!==32)return null;
    }else if(type==='ssh-rsa'){
      // SSH mpints use a sign bit and no redundant leading octets.
      const exponent=read(),modulus=read();
      if([exponent,modulus].some(v=>(v[0]&128)||(!v[0]&&!(v[1]&128))||!(v[v.length-1]&1)))return null;
      if(exponent.length>5||exponent.reduce((n,v)=>n*256+v,0)<3||modulus.length<257)return null;
    }else{
      const curve=type.match(/nistp\d+/)[0];
      if(String.fromCharCode(...read())!==curve)return null;
      const point=read();
      if(point[0]!==4||point.length!==1+2*Math.ceil(Number(curve.slice(5))/8))return null;
      await crypto.subtle.importKey('raw',point,{name:'ECDSA',namedCurve:'P-'+curve.slice(5)},false,['verify']);
    }
    if(type.startsWith('sk-'))read();
    if(offset!==blob.length)return null;
    const digest=await crypto.subtle.digest('SHA-256',blob);
    return 'SHA256:'+btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/=+$/,'');
  }catch{return null;}
}


