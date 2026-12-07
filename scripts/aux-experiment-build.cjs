// Isolated Windows source experiment. Never writes .tools or Helix configuration.
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const runtime=path.resolve(__dirname,'../.runtime');
const root=path.join(runtime,'texyon-vscode-v0.4.0'),deps=path.join(runtime,'protocol-deps');
if(!fs.existsSync(path.join(deps,'.vcpkg-root')))throw Error('Prepare the pinned native dependencies first; see docs/aux-state-experiment.md');
const env={...process.env,CARGO_TARGET_DIR:path.join(runtime,'protocol-target'),CARGO_BUILD_JOBS:'1',NUM_JOBS:'1',RUST_TEST_THREADS:'1',TEXYON_DEP_BACKEND:'vcpkg',VCPKG_ROOT:deps,VCPKGRS_TRIPLET:'x64-windows-static-release',VCPKG_INSTALLED_ROOT:path.join(deps,'installed'),RUSTFLAGS:'-Ctarget-feature=+crt-static'};
const child=spawn('cargo.exe',process.argv.slice(2),{cwd:root,env,windowsHide:true,stdio:'inherit'});
child.once('error',e=>{console.error(e);process.exitCode=1;});
child.once('exit',code=>process.exitCode=code??1);
