// Applies an opt-in local patch to the pinned source archive, never .tools.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const root=path.resolve(process.argv[2]||'.runtime/texyon-vscode-v0.4.0');
const runtime=path.resolve(__dirname,'../.runtime'),rel=path.relative(runtime,root);
if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('Use an isolated .runtime source tree');
const backup=path.join(runtime,'aux-original');
function edit(name,fn){const file=path.join(root,name),original=path.join(backup,name);fs.mkdirSync(path.dirname(original),{recursive:true});if(!fs.existsSync(original))fs.copyFileSync(file,original);const text=fs.readFileSync(original,'utf8');fs.writeFileSync(file,fn(text));}
function replace(text,from,to){if(!text.includes(from))throw Error('Pinned source mismatch: '+from.slice(0,100));return text.replace(from,to);}
const tracker=String.raw`//! Conservative auxiliary baseline for the local protocol experiment.
use std::collections::BTreeMap;

type Fingerprint = BTreeMap<String, u64>;

#[derive(Default)]
pub(super) struct AuxiliaryBaseline {
    baseline: Option<Fingerprint>,
    verified: bool,
    changed: Vec<String>,
}

impl AuxiliaryBaseline {
    pub(super) fn begin(&mut self, before: &Fingerprint) -> bool {
        let eligible = self.verified && self.baseline.as_ref() == Some(before);
        self.verified = false;
        if !eligible { self.baseline = None; }
        eligible
    }

    pub(super) fn complete(&mut self, before: &Fingerprint, after: Fingerprint, eligible: bool, complete: bool) {
        self.changed = changed_files(before, &after);
        self.verified = eligible && complete && self.changed.is_empty();
        if !self.verified { self.baseline = None; }
    }

    pub(super) fn full_pass(&mut self, before: &Fingerprint, after: Fingerprint, complete: bool) -> bool {
        self.changed = changed_files(before, &after);
        let rerun = !complete || !self.changed.is_empty();
        self.verified = !rerun;
        self.baseline = self.verified.then_some(after);
        rerun
    }

    pub(super) fn stable(&self) -> bool { self.verified }
    pub(super) fn established(&self) -> bool { self.baseline.is_some() }
    pub(super) fn changed(&self) -> Vec<String> { self.changed.clone() }
}

fn changed_files(before: &Fingerprint, after: &Fingerprint) -> Vec<String> {
    before.keys().chain(after.keys()).filter(|name| before.get(*name) != after.get(*name))
        .cloned().collect::<std::collections::BTreeSet<_>>().into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn files(value: u64) -> Fingerprint { BTreeMap::from([("main.aux".into(),value)]) }
    fn settled() -> AuxiliaryBaseline {
        let mut state=AuxiliaryBaseline::default();
        assert!(!state.full_pass(&files(1),files(1),true)); state
    }
    #[test] fn unknown_cannot_certify_unchanged_files() {
        let mut s=AuxiliaryBaseline::default();let eligible=s.begin(&files(1));
        s.complete(&files(1),files(1),eligible,true);assert!(!s.stable());assert!(!s.established());
    }
    #[test] fn stable_checkpoint_preserves_certificate() {
        let mut s=settled();let eligible=s.begin(&files(1));assert!(!s.stable());
        s.complete(&files(1),files(1),eligible,true);assert!(s.stable());
    }
    #[test] fn changed_aux_invalidates_checkpoint_baseline() {
        let mut s=settled();let eligible=s.begin(&files(1));s.complete(&files(1),files(2),eligible,true);
        assert!(!s.stable());assert!(!s.established());assert_eq!(s.changed(),vec!["main.aux"]);
    }
    #[test] fn equal_outputs_after_invalidating_do_not_recertify() {
        let mut s=settled();let eligible=s.begin(&files(1));s.complete(&files(1),files(2),eligible,true);
        let eligible=s.begin(&files(2));s.complete(&files(2),files(2),eligible,true);assert!(!s.stable());
    }
    #[test] fn cancelled_or_partial_run_cannot_certify() {
        let mut s=settled();let eligible=s.begin(&files(1));s.complete(&files(1),files(1),eligible,false);assert!(!s.stable());
    }
    #[test] fn changed_input_baseline_is_rejected() {
        let mut s=settled();let eligible=s.begin(&files(2));assert!(!eligible);
        s.complete(&files(2),files(2),eligible,true);assert!(!s.stable());
    }
    #[test] fn full_pass_alone_restores_certificate() {
        let mut s=AuxiliaryBaseline::default();assert!(s.full_pass(&files(1),files(2),true));
        assert!(!s.full_pass(&files(2),files(2),true));assert!(s.stable());
    }
    #[test] fn created_and_deleted_files_are_reported() {
        let mut s=settled();let after=BTreeMap::from([("new.toc".into(),4)]);
        assert!(s.full_pass(&files(1),after,true));assert_eq!(s.changed(),vec!["main.aux","new.toc"]);
    }
}
`;
const trackerFile=path.join(root,'crates/live_preview/src/aux_state.rs');fs.writeFileSync(trackerFile,tracker);
edit('crates/live_preview/src/session.rs',text=>{
 text=replace(text,'use std::{','#[path = "aux_state.rs"]\nmod aux_state;\nuse aux_state::AuxiliaryBaseline;\n\nuse std::{');
 text=replace(text,'    transcript: SentTranscript,','    transcript: SentTranscript,\n    auxiliary: AuxiliaryBaseline,');
 text=replace(text,'            transcript: SentTranscript::default(),','            transcript: SentTranscript::default(),\n            auxiliary: AuxiliaryBaseline::default(),');
 text=replace(text,'        self.revisions = files;\n\n        self.begin_operation()?;','        self.revisions = files;\n\n        let before = self.auxiliary_fingerprint();\n        let eligible = self.auxiliary.begin(&before);\n        self.begin_operation()?;');
 text=replace(text,'        self.collect(normalize(run))\n    }','        let output = self.collect(normalize(run))?;\n        let complete = Self::auxiliary_complete(&output);\n        self.auxiliary.complete(&before, self.auxiliary_fingerprint(), eligible, complete);\n        Ok(output)\n    }');
 text=replace(text,'        self.begin_operation()?;\n        let run = self\n            .processor\n            .continue_tail','        let before = self.auxiliary_fingerprint();\n        let eligible = self.auxiliary.begin(&before);\n        self.begin_operation()?;\n        let run = self\n            .processor\n            .continue_tail');
 text=replace(text,'        self.collect(run).map(Some)','        let output = self.collect(run)?;\n        self.auxiliary.complete(&before, self.auxiliary_fingerprint(), eligible, Self::auxiliary_complete(&output));\n        Ok(Some(output))');
 text=replace(text,'        let before = self.processor.engine().written_fingerprint(&skip);','        let before = self.processor.engine().written_fingerprint(&skip);\n        self.auxiliary.begin(&before);');
 text=replace(text,'        let rerun = self.processor.engine().written_fingerprint(&skip) != before;','        let after = self.processor.engine().written_fingerprint(&skip);\n        let rerun = self.auxiliary.full_pass(&before, after, Self::auxiliary_complete(&output));');
 text=replace(text,'    /// Run the preview\'s own XDV through xdvipdfmx, so the export matches',`    fn auxiliary_fingerprint(&self) -> BTreeMap<String, u64> {
        self.processor.engine().written_fingerprint(&[self.log_name.as_str(), self.xdv_name.as_str()])
    }

    fn auxiliary_complete(output: &CompileOutput) -> bool {
        output.published && !output.tail_pending && output.aborted.is_none() && output.outcome != Outcome::Errors
    }

    /// Local experimental certificate, valid only within this resident session.
    pub fn auxiliary_state(&self) -> texyon_preview_protocol::session::AuxiliaryState {
        texyon_preview_protocol::session::AuxiliaryState {
            stable: self.auxiliary.stable(),
            baseline_established: self.auxiliary.established(),
            changed_files: self.auxiliary.changed(),
        }
    }

    /// Run the preview's own XDV through xdvipdfmx, so the export matches`);
 return text;
});
edit('crates/preview_protocol/src/session.rs',text=>{
 text=replace(text,'    FullPass,','    FullPass,\n\n    /// Inspect the local experiment\'s conservative auxiliary baseline.\n    AuxiliaryState,');
 text=replace(text,'/// A reply to the host.',`/// Local experiment result, not a certificate for external bibliography inputs.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuxiliaryState {
    /// A complete operation preserved an already converged auxiliary baseline.
    pub stable: bool,
    /// A successful full pass established the baseline used by checkpoints.
    pub baseline_established: bool,
    /// Generated files whose contents changed in the latest operation.
    pub changed_files: Vec<String>,
}

/// A reply to the host.`);
 text=replace(text,'    /// A PDF.\n    Exported(B),','    /// Local experiment auxiliary-state query result.\n    AuxiliaryState {\n        /// The conservative session state.\n        #[serde(flatten)]\n        state: AuxiliaryState,\n    },\n    /// A PDF.\n    Exported(B),');
 return text+String.raw`

#[cfg(test)]
mod auxiliary_state_tests {
    use super::*;

    #[test]
    fn optional_query_and_response_round_trip() {
        let query: SessionRequest = serde_json::from_str(r#"{"op":"auxiliaryState"}"#).unwrap();
        assert!(matches!(query, SessionRequest::AuxiliaryState));
        let response: Response<InlineBytes> = Response::AuxiliaryState {
            state: AuxiliaryState {
                stable: true,
                baseline_established: true,
                changed_files: vec![],
            },
        };
        let value = serde_json::to_value(&response).unwrap();
        assert_eq!(value, serde_json::json!({"status":"auxiliaryState", "stable":true, "baselineEstablished":true, "changedFiles":[]}));
        let decoded: Response<InlineBytes> = serde_json::from_value(value).unwrap();
        assert!(matches!(decoded, Response::AuxiliaryState { state: AuxiliaryState { stable: true, .. } }));
    }
}
`;
});
edit('crates/live_preview/src/dispatch.rs',text=>replace(text,'        SessionRequest::FullPass =>',`        SessionRequest::AuxiliaryState => Response::AuxiliaryState { state: session.auxiliary_state() },
        SessionRequest::FullPass =>`));
// Test-only portability fix: the native Windows host legitimately returns '\\'.
edit('crates/xtask/src/test.rs',text=>replace(text,'        source.path == CHILD,',String.raw`        source.path.replace('\\', "/") == CHILD,`));
const files=['crates/live_preview/src/session.rs','crates/preview_protocol/src/session.rs','crates/live_preview/src/dispatch.rs','crates/live_preview/src/aux_state.rs','crates/xtask/src/test.rs'];
execFileSync('cargo.exe',['fmt','--all'],{cwd:root,windowsHide:true,stdio:'inherit'});
const manifest={base:'vscode-v0.4.0',experimental:true,files:files.map(name=>({name,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(root,name))).digest('hex')}))};
fs.writeFileSync(path.join(runtime,'aux-patch-manifest.json'),JSON.stringify(manifest,null,2));
console.log('Prepared isolated auxiliary-state experiment');
