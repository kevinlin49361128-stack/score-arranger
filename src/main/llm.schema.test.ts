import {afterEach,expect,it,vi} from "vitest";
vi.mock("electron",()=>({app:{getPath:()=>"/tmp/score-schema-qa-no-user-settings"}}));
import {callLLMEditPlan} from "./llm";
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
const ctx={userRequest:"小提琴降八度",measureCount:8,parts:[{part_id:"violin_1",name:"小提琴"}]};
function setup(operation:Record<string,unknown>){
 vi.stubEnv("LLM_PROVIDER","ollama");vi.stubEnv("LLM_BASE_URL","http://127.0.0.1:11434/v1");vi.stubEnv("LLM_API_KEY","");vi.stubEnv("ANTHROPIC_API_KEY","");
 const fetch=vi.fn().mockResolvedValue({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({summary:"移八度",notes:"",operations:[{op:"transpose",part_id:"violin_1",measure_start:1,measure_end:2,semitones:-12,reason:"降低音域",...operation}]})}}]})});
 vi.stubGlobal("fetch",fetch);return fetch;
}
it("實際 provider 請求帶 Ollama JSON Schema，回應仍經本機驗證",async()=>{
 const fetch=setup({});const result=await callLLMEditPlan(ctx);
 expect(result.operations[0].semitones).toBe(-12);
 const body=JSON.parse(fetch.mock.calls[0][1].body);
 expect(body.response_format.json_schema.strict).toBe(true);
 expect(body.response_format.json_schema.schema.properties.operations.maxItems).toBe(32);
});
it("供應者忽略 Schema 也不能把不存在聲部或超界操作夾入範圍",async()=>{
 setup({part_id:"invented",measure_start:999});await expect(callLLMEditPlan(ctx)).rejects.toThrow();
});
