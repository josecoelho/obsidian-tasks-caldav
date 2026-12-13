import { RateLimitedHttpClient, retryAfterTime, CalDAVRateLimitError } from './httpClient';

test('429 pauses subsequent instances sharing an origin but not another server',async()=>{
  let now=10000;
  const request=jest.fn().mockResolvedValueOnce({status:429,headers:{'Retry-After':'60'},text:''}).mockResolvedValue({status:207,headers:{},text:''});
  const cooldowns=new Map<string,number>();
  const first=new RateLimitedHttpClient({request},()=>now,cooldowns);
  const second=new RateLimitedHttpClient({request},()=>now,cooldowns);
  await expect(first.request({url:'https://test.invalid/cal1',method:'REPORT'})).rejects.toBeInstanceOf(CalDAVRateLimitError);
  await expect(second.request({url:'https://test.invalid/cal2',method:'PROPFIND'})).rejects.toThrow('HTTP 429');
  expect(request).toHaveBeenCalledTimes(1);
  await second.request({url:'https://other.invalid/cal',method:'REPORT'});
  now+=60001;
  await second.request({url:'https://test.invalid/cal2',method:'REPORT'});
  expect(request).toHaveBeenCalledTimes(3);
});
test('Retry-After supports date and missing header fallback',()=>{
  const now=Date.parse('2026-12-13T10:00:00Z');
  expect(retryAfterTime({'retry-after':'Sun, 13 Dec 2026 10:10:00 GMT'},now)).toBe(now+600000);
  expect(retryAfterTime({},now)).toBe(now+300000);
});
