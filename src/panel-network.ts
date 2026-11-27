import { isIP } from 'node:net';

export function panelOrigin(value:string,allowLan=false){
 const origin=new URL(value);
 const local=['127.0.0.1','localhost','[::1]'].includes(origin.hostname);
 const [first,second]=origin.hostname.split('.').map(Number);
 const privateIPv4=isIP(origin.hostname)===4&&(first===10||(first===172&&second>=16&&second<=31)||(first===192&&second===168));
 if(origin.origin!==value||origin.protocol!=='http:'||(!local&&!(allowLan&&privateIPv4)))throw Error('Use Origin HTTP local ou habilite explicitamente a rede local com um endereço IPv4 privado.');
 return origin;
}
