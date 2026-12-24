import {defaultPython,executionEnv} from "./localOptions.js";
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { ProjectScanner } from './scanner.js';
import { hashText } from './blockParser.js';
import type { TestRunResult } from './types.js';

/** Executes checks without a command shell; syntax success is never functional evidence. */
export async function runFileCheck(scanner: ProjectScanner, filePath: string, blockName?: string, python?:string,node?:string,execute=false): Promise<TestRunResult> {
  const started = Date.now();
  const read = scanner.readTextFile(filePath);
  if (!read) throw new Error('文件不存在或不是可读取文本');
  const abs = scanner.resolveSafePath(filePath);
  if (!abs) throw new Error('无效路径');
  const ext = path.extname(filePath).toLowerCase();
  let testType: TestRunResult['testType'] = 'syntax';
  let command = node||process.execPath;
  let args: string[] = [];
  if(execute){
    if(![".py",".js",".cjs",".mjs"].includes(ext))throw new Error("运行文件仅支持 Python 和 JavaScript");
    testType="run";
    if(ext===".py")command=python||defaultPython();
    args=[abs];
  }else if (ext === '.py') {
    command = python || defaultPython();
    if (/^test_.*\.py$|.*_test\.py$/.test(path.basename(filePath))) {
      testType = 'unit';
      args = ['-m', 'pytest', abs, ...(blockName ? ['-k', blockName] : []), '-v'];
    } else {
      args = ['-c', 'import ast,sys,tokenize; ast.parse(tokenize.open(sys.argv[1]).read(), filename=sys.argv[1])', abs];
    }
  } else if (['.js', '.mjs', '.cjs'].includes(ext)) args = ['--check', abs];
  else if (ext === '.json') args = ['-e', 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))', abs];
  else testType = 'readability';
  const base = {
    id: crypto.randomUUID(), filePath, blockName, testType,
    targetVersion: hashText(read.content), createdAt: new Date().toISOString(),
    command: [command, ...args].map(a => JSON.stringify(a)).join(' '),
  };
  if (testType === 'readability') return {
    ...base, command: 'read', status: 'unsupported', passed: false, exitCode: -1,
    durationMs: Date.now() - started, output: '文件可读取；当前无可用执行器，尚未执行功能测试。',
  };
  return new Promise(resolve => {
    const child = spawn(command, args, {cwd: scanner.projectRoot, shell: false, windowsHide: true, detached:process.platform!=="win32",env:executionEnv(scanner.projectRoot,command)});
    let output = '', finished = false, timedOut = false;
    const append = (data: Buffer) => { output = (output + data.toString()).slice(-200_000); };
    const finish = (code: number, status: TestRunResult['status']) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (hashText(scanner.readTextFile(filePath)?.content ?? '') !== base.targetVersion) status = 'stale';
      resolve({...base, status, passed: status === 'passed', exitCode: code,
        durationMs: Date.now() - started,
        output: `${testType==='run'?'运行文件':testType === 'unit' ? '单元测试' : '语法检查（尚未执行功能测试）'}：${status}\n${output}`});
    };
    child.stdin.end();
    const timer=setTimeout(()=>{
      timedOut=true;
      if(child.pid){
        if(process.platform==="win32")spawnSync("taskkill.exe",["/PID",String(child.pid),"/T","/F"],{windowsHide:true,timeout:3000});
        else try{process.kill(-child.pid,"SIGKILL");}catch{/* already exited */}
      }
      child.kill();
    },execute?30000:20000);
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.on('error', error => { output += error.message; finish(-1, 'environment-missing'); });
    child.on('close', code => finish(code ?? -1, timedOut ? 'timeout' : code === 0 ? 'passed' : testType === 'unit' && code === 5 ? 'no-tests' : 'failed'));
  });
}
