import { requestUrl } from 'obsidian';

export interface HttpResponse {
  status: number;
  text: string;
  headers: Record<string, string>;
}

export interface HttpRequest {
  url: string;
  method: string;
  headers?: Record<string, string>;
  body?: string;
  throw?: boolean;
}

export interface HttpClient {
  request(params: HttpRequest): Promise<HttpResponse>;
}

/**
 * Default HttpClient that delegates to Obsidian's requestUrl.
 * Used in production; tests and E2E can substitute a different implementation.
 */
export class ObsidianHttpClient implements HttpClient {
  async request(params: HttpRequest): Promise<HttpResponse> {
    const response = await requestUrl({
      url: params.url,
      method: params.method,
      headers: params.headers,
      body: params.body,
      throw: params.throw,
    });
    return {
      status: response.status,
      text: response.text,
      headers: response.headers,
    };
  }
}

/** Shared by discovery and sync clients, including newly constructed engines. */
export class CalDAVRateLimitError extends Error {
  constructor(public readonly retryAt:number) {
    super('CalDAV server returned HTTP 429 (Too Many Requests). Requests paused until '+new Date(retryAt).toISOString()+'. Check server authentication/rate-limit logs and retry after the pause.');
    this.name='CalDAVRateLimitError';
  }
}

export function retryAfterTime(headers:Record<string,string>, now:number):number{
  const header=Object.entries(headers).find(([name])=>name.toLowerCase()==='retry-after')?.[1]?.trim();
  if(header){
    const value=/^\d+$/.test(header)?now+Number(header)*1000:Date.parse(header);
    if(Number.isFinite(value)&&Math.abs(value)<8.64e15)return Math.max(now+1000,value);
  }
  return now+5*60*1000;
}

const blockedOrigins=new Map<string,number>();
export class RateLimitedHttpClient implements HttpClient {
  constructor(private readonly underlying:HttpClient, private readonly clock:()=>number=Date.now, private readonly cooldowns=blockedOrigins){}
  async request(params:HttpRequest):Promise<HttpResponse>{
    const origin=new URL(params.url).origin;
    const now=this.clock(),blocked=this.cooldowns.get(origin);
    if(blocked!==undefined&&blocked>now)throw new CalDAVRateLimitError(blocked);
    this.cooldowns.delete(origin);
    const response=await this.underlying.request(params);
    if(response.status===429){
      const retry=retryAfterTime(response.headers,this.clock());
      const until=Math.max(retry,this.cooldowns.get(origin)??0);
      this.cooldowns.set(origin,until);
      throw new CalDAVRateLimitError(until);
    }
    return response;
  }
}
export function rateLimitedHttpClient(client?:HttpClient):HttpClient{
  return client instanceof RateLimitedHttpClient?client:new RateLimitedHttpClient(client??new ObsidianHttpClient());
}
