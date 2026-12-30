import {createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
const keyFile=process.env.DI_KEY_FILE;
if(!keyFile)throw new Error('DI_KEY_FILE must identify the disposable local API key file');
const key=readFileSync(keyFile,'utf8');
export const api='http://127.0.0.1:3197';
export function userId(n){return 'f1000000-0000-0000-0000-00000000000'+n;}
export function tokenFor(n){
 const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const part=encode({alg:'HS256',typ:'JWT'})+'.'+encode({role:n?'authenticated':'anon',...(n?{sub:userId(n)}:{}),exp:Math.floor(Date.now()/1000)+7200});
 return part+'.'+createHmac('sha256',key).update(part).digest('base64url');
}
