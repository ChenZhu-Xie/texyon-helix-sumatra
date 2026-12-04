const fs=require('node:fs');
function resolveMode(config){
 if(!config.modeFile)return config;
 const {mode}=JSON.parse(fs.readFileSync(config.modeFile,'utf8'));
 if(!['hybrid','latexmk','texyon'].includes(mode))throw Error('mode must be hybrid, latexmk or texyon');
 return {...config,route:{hybrid:'auto',latexmk:'latexmk',texyon:'texyon'}[mode],pureTeXyoN:mode==='texyon',selectedMode:mode};
}
module.exports={resolveMode};
