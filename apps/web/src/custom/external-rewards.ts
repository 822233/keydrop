import type {ExternalRewardEndpoint,ExternalRewardHook} from '@/lib/server/external-reward-http';
// 部署者注册自己控制的服务；后台只能选择整合 ID，不能提交任意 URL。
export const externalRewardEndpoints:Readonly<Record<string,ExternalRewardEndpoint>>={
  "media-parser": {
    url: "https://york.qd.je/api/integrations/keydrop/reward",
    secretName: "MEDIA_PARSER",
  },
};
// hook 必须以 operationId 实现持久化幂等，并遵守 signal；与 HTTP 端点 ID 不可重复。
export const externalRewardHooks:Readonly<Record<string,ExternalRewardHook>>={};
