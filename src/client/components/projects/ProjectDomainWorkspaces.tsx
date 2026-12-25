import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  Cpu,
  FlaskConical,
  GitBranch,
  LineChart,
  Plus,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { isSafeHttpUrl, todayLocalDate } from '../../../shared/domainLogic';
import {
  COMMON_DEV_TOOL_SUGGESTIONS,
  detectSensitiveCredentials,
  mergeDomainSpecs,
  shouldEnableDigitalVlsiPanel,
  shouldEnableEmbeddedPanel,
  type ProjectAiAssistRecord,
  type ProjectAiMetricTarget,
  type ProjectDomainSpecs,
  type ProjectExperiment,
  type ProjectSimulationParam,
  type ProjectTestResult,
  type ProjectVersion,
} from '../../../shared/projectTypes';
import type { ProjectRecord } from '../../../shared/types';
import { api } from '../../api';

interface ProjectDomainWorkspacesProps {
  section: 'hardware' | 'software' | 'aiml' | 'simulation';
  project: ProjectRecord;
  experiments: ProjectExperiment[];
  tests: ProjectTestResult[];
  versions: ProjectVersion[];
  onRefresh: () => Promise<void>;
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const ProjectDomainWorkspaces: React.FC<ProjectDomainWorkspacesProps> = ({
  section,
  project,
  experiments,
  tests,
  versions,
  onRefresh,
  toast,
}) => {
  const [specs, setSpecs] = useState<ProjectDomainSpecs>(() => mergeDomainSpecs(project.domainSpecs));
  const [saving, setSaving] = useState(false);

  // Add Test Result form
  const [testName, setTestName] = useState('');
  const [testCond, setTestCond] = useState('');
  const [testTheoretical, setTestTheoretical] = useState('');
  const [testSimulated, setTestSimulated] = useState('');
  const [testExpected, setTestExpected] = useState('');
  const [testMeasured, setTestMeasured] = useState('');
  const [testUnit, setTestUnit] = useState('');
  const [testInstrument, setTestInstrument] = useState('');
  const [testUncertainty, setTestUncertainty] = useState('');
  const [testStatus, setTestStatus] = useState<'pending' | 'passed' | 'failed' | 'partial'>('pending');
  const [testRev, setTestRev] = useState('');

  // Add Experiment / Run form
  const [expTitle, setExpTitle] = useState('');
  const [expHypothesis, setExpHypothesis] = useState('');
  const [expRev, setExpRev] = useState('');
  const [expSeed, setExpSeed] = useState('');
  const [expConfigText, setExpConfigText] = useState('');
  const [expMetricsText, setExpMetricsText] = useState('');
  const [expStatus, setExpStatus] = useState<'planned' | 'running' | 'completed' | 'failed'>('completed');
  const [expOutcome, setExpOutcome] = useState('');

  // Software Version / Release form
  const [verTag, setVerTag] = useState('');
  const [verTitle, setVerTitle] = useState('');
  const [verSummary, setVerSummary] = useState('');
  const [verCommit, setVerCommit] = useState('');

  // Software AI-Assist Log form
  const [aiTool, setAiTool] = useState('Codex');
  const [aiPurpose, setAiPurpose] = useState('');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiOutput, setAiOutput] = useState('');
  const [aiValidation, setAiValidation] = useState<'pending' | 'verified' | 'bugs_found' | 'rejected'>('verified');
  const [aiDecision, setAiDecision] = useState<'accepted' | 'modified' | 'rejected' | 'pending'>('modified');
  const [aiIssues, setAiIssues] = useState('');

  // AI/ML Target Metric form
  const [metricName, setMetricName] = useState('');
  const [metricSplit, setMetricSplit] = useState<'train' | 'validation' | 'test' | 'benchmark'>('test');
  const [metricTarget, setMetricTarget] = useState('');
  const [metricMeasured, setMetricMeasured] = useState('');
  const [metricUnit, setMetricUnit] = useState('');

  // Simulation Parameter form
  const [paramName, setParamName] = useState('');
  const [paramVal, setParamVal] = useState('');
  const [paramUnit, setParamUnit] = useState('');
  const [paramNotes, setParamNotes] = useState('');

  useEffect(() => {
    setSpecs(mergeDomainSpecs(project.domainSpecs));
  }, [project.id, project.updatedAt]);

  const saveSpecs = async (nextSpecs: ProjectDomainSpecs = specs) => {
    setSaving(true);
    try {
      await api.put(`/api/projects/${project.id}`, { domainSpecs: nextSpecs });
      await onRefresh();
      toast('Technical specifications saved', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save specs', 'error');
    } finally {
      setSaving(false);
    }
  };

  const addTestResult = async (domain: ProjectTestResult['domain'], defaultType: ProjectTestResult['testType']) => {
    if (!testName.trim()) {
      toast('Test name is required.', 'error');
      return;
    }
    try {
      await api.post(`/api/projects/${project.id}/tests`, {
        domain,
        testType: defaultType,
        name: testName.trim(),
        conditionLabel: testCond.trim(),
        theoreticalValue: testTheoretical.trim(),
        simulatedValue: testSimulated.trim(),
        expectedValue: testExpected.trim(),
        measuredValue: testMeasured.trim(),
        unit: testUnit.trim(),
        instrument: testInstrument.trim(),
        uncertainty: testUncertainty.trim(),
        status: testStatus,
        prototypeRevision: testRev.trim(),
      });
      setTestName('');
      setTestCond('');
      setTestTheoretical('');
      setTestSimulated('');
      setTestExpected('');
      setTestMeasured('');
      setTestUnit('');
      setTestInstrument('');
      setTestUncertainty('');
      setTestRev('');
      await onRefresh();
      toast('Test result recorded', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to record test', 'error');
    }
  };

  const deleteTest = async (testId: string) => {
    await api.del(`/api/projects/${project.id}/tests/${testId}`);
    await onRefresh();
  };

  const addExperiment = async (domain: ProjectExperiment['domain']) => {
    if (!expTitle.trim()) {
      toast('Experiment / Run title is required.', 'error');
      return;
    }
    const parseKvOrJson = (raw: string): Record<string, unknown> => {
      const trimmed = raw.trim();
      if (!trimmed) return {};
      if (trimmed.startsWith('{')) {
        try {
          return JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
          return { raw: trimmed };
        }
      }
      const out: Record<string, unknown> = {};
      for (const part of trimmed.split(',')) {
        const [k, v] = part.split(/[:=]/).map((s) => s.trim());
        if (k) out[k] = v ?? '';
      }
      return out;
    };
    try {
      await api.post(`/api/projects/${project.id}/experiments`, {
        domain,
        title: expTitle.trim(),
        hypothesis: expHypothesis.trim(),
        revisionLabel: expRev.trim(),
        seedValue: expSeed.trim(),
        configJson: parseKvOrJson(expConfigText),
        metricsJson: parseKvOrJson(expMetricsText),
        status: expStatus,
        outcomeSummary: expOutcome.trim(),
      });
      setExpTitle('');
      setExpHypothesis('');
      setExpRev('');
      setExpSeed('');
      setExpConfigText('');
      setExpMetricsText('');
      setExpOutcome('');
      await onRefresh();
      toast('Experiment run saved', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save run', 'error');
    }
  };

  const deleteExperiment = async (expId: string) => {
    await api.del(`/api/projects/${project.id}/experiments/${expId}`);
    await onRefresh();
  };

  const addVersion = async () => {
    if (!verTag.trim()) {
      toast('Version tag is required.', 'error');
      return;
    }
    try {
      await api.post(`/api/projects/${project.id}/versions`, {
        versionTag: verTag.trim(),
        domain: 'software',
        title: verTitle.trim(),
        summary: verSummary.trim(),
        commitRef: verCommit.trim(),
      });
      setVerTag('');
      setVerTitle('');
      setVerSummary('');
      setVerCommit('');
      await onRefresh();
      toast('Version logged', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to log version', 'error');
    }
  };

  const deleteVersion = async (verId: string) => {
    await api.del(`/api/projects/${project.id}/versions/${verId}`);
    await onRefresh();
  };

  const addAiAssistLog = async () => {
    if (!aiPurpose.trim() && !aiPrompt.trim()) {
      toast('Describe purpose or prompt summary.', 'error');
      return;
    }
    const secCheck = detectSensitiveCredentials(`${aiPrompt}\n${aiOutput}\n${aiIssues}`);
    if (secCheck.hasSensitiveContent) {
      toast(
        `Blocked: ${secCheck.matches.join(', ')} detected. Remove API keys, tokens, or passwords before saving.`,
        'error'
      );
      return;
    }
    const rec: ProjectAiAssistRecord = {
      id: `ai-${Date.now()}`,
      timestamp: todayLocalDate(),
      toolName: aiTool.trim() || 'AI Tool',
      purpose: aiPurpose.trim(),
      promptSummary: aiPrompt.trim(),
      generatedSummary: aiOutput.trim(),
      validationStatus: aiValidation,
      decision: aiDecision,
      issuesFound: aiIssues.trim(),
    };
    const nextSpecs: ProjectDomainSpecs = {
      ...specs,
      software: {
        ...specs.software,
        aiAssistLogs: [rec, ...specs.software.aiAssistLogs],
      },
    };
    setSpecs(nextSpecs);
    setAiPurpose('');
    setAiPrompt('');
    setAiOutput('');
    setAiIssues('');
    await saveSpecs(nextSpecs);
  };

  const addAiMetric = async () => {
    if (!metricName.trim()) return;
    const item: ProjectAiMetricTarget = {
      id: `met-${Date.now()}`,
      metricName: metricName.trim(),
      split: metricSplit,
      targetValue: metricTarget.trim(),
      measuredValue: metricMeasured.trim(),
      unit: metricUnit.trim(),
      notes: '',
    };
    const nextSpecs: ProjectDomainSpecs = {
      ...specs,
      aiml: {
        ...specs.aiml,
        targetMetrics: [...specs.aiml.targetMetrics, item],
      },
    };
    setSpecs(nextSpecs);
    setMetricName('');
    setMetricTarget('');
    setMetricMeasured('');
    setMetricUnit('');
    await saveSpecs(nextSpecs);
  };

  const addSimParam = async () => {
    if (!paramName.trim()) return;
    const item: ProjectSimulationParam = {
      id: `sp-${Date.now()}`,
      name: paramName.trim(),
      value: paramVal.trim(),
      unit: paramUnit.trim(),
      notes: paramNotes.trim(),
    };
    const nextSpecs: ProjectDomainSpecs = {
      ...specs,
      simulation: {
        ...specs.simulation,
        parameters: [...specs.simulation.parameters, item],
      },
    };
    setSpecs(nextSpecs);
    setParamName('');
    setParamVal('');
    setParamUnit('');
    setParamNotes('');
    await saveSpecs(nextSpecs);
  };

  const showEmbedded = shouldEnableEmbeddedPanel(project.subcategoryNames || [], project.tags || [], specs);
  const showVlsi = shouldEnableDigitalVlsiPanel(project.subcategoryNames || [], project.tags || [], specs);

  // --- HARDWARE WORKSPACE ---
  if (section === 'hardware') {
    const hwTests = tests.filter((t) => t.domain === 'hardware');
    return (
      <div className="space-y-5">
        <div
          className="p-5 rounded-xl border space-y-4"
          style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
                <Cpu size={15} style={{ color: 'var(--pr-accent)' }} /> Hardware Design & Implementation
              </h2>
              <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
                Schematics, pinout tables, PCB revisions, calculations, wiring & bench validation.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs flex items-center gap-1.5 cursor-pointer" style={{ color: 'var(--pr-text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={showEmbedded}
                  onChange={(e) =>
                    setSpecs((p) => ({
                      ...p,
                      hardware: { ...p.hardware, enableEmbeddedPanel: e.target.checked },
                    }))
                  }
                />
                Embedded Firmware
              </label>
              <label className="text-xs flex items-center gap-1.5 cursor-pointer" style={{ color: 'var(--pr-text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={showVlsi}
                  onChange={(e) =>
                    setSpecs((p) => ({
                      ...p,
                      hardware: { ...p.hardware, enableDigitalVlsiPanel: e.target.checked },
                    }))
                  }
                />
                Digital / VLSI
              </label>
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveSpecs()}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold"
                style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
              >
                {saving ? 'Saving...' : 'Save Hardware Specs'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[
              { key: 'architecture', label: 'Hardware Block Architecture' },
              { key: 'schematicsNotes', label: 'Schematics & Design Calculations' },
              { key: 'pinMappings', label: 'Connector & Signal Pin Mappings' },
              { key: 'pcbRevisionNotes', label: 'PCB Revisions & Errata' },
              { key: 'implementationNotes', label: 'Build, Assembly & Wiring Notes' },
              { key: 'safetyChecks', label: 'Electrical Safety, Power Rails & Thermal Checks' },
            ].map((f) => (
              <div key={f.key}>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  {f.label}
                </label>
                <textarea
                  rows={3}
                  value={String(specs.hardware[f.key as keyof typeof specs.hardware] || '')}
                  onChange={(e) =>
                    setSpecs((prev) => ({
                      ...prev,
                      hardware: { ...prev.hardware, [f.key]: e.target.value },
                    }))
                  }
                  className="w-full px-3 py-2 rounded-lg text-xs border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
              </div>
            ))}
          </div>

          {showEmbedded && (
            <div className="p-4 rounded-xl border space-y-3" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
              <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--pr-heading)' }}>
                Embedded Systems Panel
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {[
                  { key: 'microcontroller', label: 'MCU / SoC' },
                  { key: 'firmwareVersion', label: 'Firmware Version' },
                  { key: 'toolchain', label: 'Toolchain / SDK' },
                  { key: 'protocols', label: 'Buses & Protocols (SPI, I2C, CAN, BLE...)' },
                  { key: 'interfaces', label: 'External Interfaces' },
                  { key: 'memoryNotes', label: 'Flash / SRAM Budget' },
                ].map((f) => (
                  <div key={f.key}>
                    <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                      {f.label}
                    </label>
                    <input
                      type="text"
                      value={specs.hardware.embedded[f.key as keyof typeof specs.hardware.embedded]}
                      onChange={(e) =>
                        setSpecs((prev) => ({
                          ...prev,
                          hardware: {
                            ...prev.hardware,
                            embedded: { ...prev.hardware.embedded, [f.key]: e.target.value },
                          },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                      style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                    />
                  </div>
                ))}
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                    GPIO Pin Assignments
                  </label>
                  <textarea
                    rows={2}
                    value={specs.hardware.embedded.pinAssignments}
                    onChange={(e) =>
                      setSpecs((prev) => ({
                        ...prev,
                        hardware: {
                          ...prev.hardware,
                          embedded: { ...prev.hardware.embedded, pinAssignments: e.target.value },
                        },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                    style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                  />
                </div>
              </div>
            </div>
          )}

          {showVlsi && (
            <div className="p-4 rounded-xl border space-y-3" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
              <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--pr-heading)' }}>
                Digital Systems / VLSI / FPGA Panel
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {[
                  { key: 'targetDevice', label: 'Target FPGA / Process Node' },
                  { key: 'hdlLanguage', label: 'HDL (Verilog / VHDL / SystemVerilog)' },
                  { key: 'clockDomainNotes', label: 'Clocking & Timing Closure' },
                ].map((f) => (
                  <div key={f.key}>
                    <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                      {f.label}
                    </label>
                    <input
                      type="text"
                      value={specs.hardware.digitalVlsi[f.key as keyof typeof specs.hardware.digitalVlsi]}
                      onChange={(e) =>
                        setSpecs((prev) => ({
                          ...prev,
                          hardware: {
                            ...prev.hardware,
                            digitalVlsi: { ...prev.hardware.digitalVlsi, [f.key]: e.target.value },
                          },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                      style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                    />
                  </div>
                ))}
                {[
                  { key: 'truthTables', label: 'Truth Tables / State Machine Spec' },
                  { key: 'timingDiagrams', label: 'Timing Diagrams & Constraints' },
                  { key: 'synthesisReport', label: 'Synthesis Report & Critical Path' },
                  { key: 'resourceUtilization', label: 'LUT / FF / DSP / Power Utilization' },
                ].map((f) => (
                  <div key={f.key} className="md:col-span-3">
                    <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                      {f.label}
                    </label>
                    <textarea
                      rows={2}
                      value={specs.hardware.digitalVlsi[f.key as keyof typeof specs.hardware.digitalVlsi]}
                      onChange={(e) =>
                        setSpecs((prev) => ({
                          ...prev,
                          hardware: {
                            ...prev.hardware,
                            digitalVlsi: { ...prev.hardware.digitalVlsi, [f.key]: e.target.value },
                          },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                      style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Hardware Bench Tests & Prototype Revision Comparison */}
        <div
          className="p-4 rounded-xl border space-y-3"
          style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
        >
          <h3 className="text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
            Hardware Bench Tests & Revision Measurements ({hwTests.length})
          </h3>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
            <input
              type="text"
              value={testName}
              onChange={(e) => setTestName(e.target.value)}
              placeholder="Test (e.g., 3.3V Rail Ripple)"
              className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <input
              type="text"
              value={testExpected}
              onChange={(e) => setTestExpected(e.target.value)}
              placeholder="Expected"
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <input
              type="text"
              value={testMeasured}
              onChange={(e) => setTestMeasured(e.target.value)}
              placeholder="Measured"
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <input
              type="text"
              value={testUnit}
              onChange={(e) => setTestUnit(e.target.value)}
              placeholder="Unit (e.g. mVpp)"
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <input
              type="text"
              value={testInstrument}
              onChange={(e) => setTestInstrument(e.target.value)}
              placeholder="Instrument (Oscilloscope...)"
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <input
              type="text"
              value={testUncertainty}
              onChange={(e) => setTestUncertainty(e.target.value)}
              placeholder="Uncertainty / Condition"
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <input
              type="text"
              value={testRev}
              onChange={(e) => setTestRev(e.target.value)}
              placeholder="Revision (e.g. Rev-B)"
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <select
              value={testStatus}
              onChange={(e) => setTestStatus(e.target.value as typeof testStatus)}
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            >
              <option value="passed">Passed</option>
              <option value="failed">Failed</option>
              <option value="partial">Partial</option>
              <option value="pending">Pending</option>
            </select>
            <button
              type="button"
              onClick={() => void addTestResult('hardware', 'hardware_bench')}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              Record Bench Test
            </button>
          </div>

          {hwTests.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b text-left" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}>
                    <th className="py-2 pr-3">Test</th>
                    <th className="py-2 pr-3">Expected</th>
                    <th className="py-2 pr-3">Measured</th>
                    <th className="py-2 pr-3">Instrument</th>
                    <th className="py-2 pr-3">Revision</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
                  {hwTests.map((t) => (
                    <tr key={t.id}>
                      <td className="py-2 pr-3 font-medium" style={{ color: 'var(--pr-heading)' }}>{t.name}</td>
                      <td className="py-2 pr-3 font-mono-tabular">{t.expectedValue} {t.unit}</td>
                      <td className="py-2 pr-3 font-mono-tabular font-semibold">{t.measuredValue} {t.unit}</td>
                      <td className="py-2 pr-3">{t.instrument || '—'}</td>
                      <td className="py-2 pr-3">{t.prototypeRevision || '—'}</td>
                      <td className="py-2 pr-3 font-semibold uppercase">{t.status}</td>
                      <td className="py-2 text-right">
                        <button type="button" onClick={() => void deleteTest(t.id)} style={{ color: 'var(--pr-error)' }}>
                          <Trash2 size={12} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  // --- SOFTWARE WORKSPACE ---
  if (section === 'software') {
    const swTests = tests.filter((t) => t.domain === 'software');
    return (
      <div className="space-y-5">
        <div
          className="p-5 rounded-xl border space-y-4"
          style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
                <GitBranch size={15} style={{ color: 'var(--pr-accent)' }} /> Software Architecture, Stack & Repositories
              </h2>
              <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
                Requirements, modules, tech stack, repos, deployment, releases & AI-assisted dev verification.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <label className="text-xs flex items-center gap-1.5 cursor-pointer" style={{ color: 'var(--pr-text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={Boolean(specs.software.enableAiMlPanel)}
                  onChange={(e) =>
                    setSpecs((p) => ({
                      ...p,
                      software: { ...p.software, enableAiMlPanel: e.target.checked },
                    }))
                  }
                />
                Enable AI / ML Model Tab
              </label>
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveSpecs()}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold"
                style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
              >
                {saving ? 'Saving...' : 'Save Software Specs'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                Repository URL (http/https)
              </label>
              <input
                type="url"
                value={specs.software.repoUrl}
                onChange={(e) => setSpecs((p) => ({ ...p, software: { ...p.software, repoUrl: e.target.value } }))}
                placeholder="https://github.com/..."
                className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
              {specs.software.repoUrl && !isSafeHttpUrl(specs.software.repoUrl) && (
                <span className="text-[11px]" style={{ color: 'var(--pr-error)' }}>
                  Only http:// or https:// URLs permitted.
                </span>
              )}
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                Active Branch
              </label>
              <input
                type="text"
                value={specs.software.branch}
                onChange={(e) => setSpecs((p) => ({ ...p, software: { ...p.software, branch: e.target.value } }))}
                placeholder="main"
                className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                Commit / Tag Ref
              </label>
              <input
                type="text"
                value={specs.software.commitRef}
                onChange={(e) => setSpecs((p) => ({ ...p, software: { ...p.software, commitRef: e.target.value } }))}
                placeholder="v1.2.0 / 8a4c1d2"
                className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[
              { key: 'requirements', label: 'Functional & Non-Functional Requirements' },
              { key: 'features', label: 'Core Features & User Flows' },
              { key: 'architecture', label: 'System Architecture & Components' },
              { key: 'techStack', label: 'Tech Stack, Languages, Frameworks & Libraries' },
              { key: 'dbSchemaNotes', label: 'Database Schema & API Contracts' },
              { key: 'deploymentNotes', label: 'Dev Environment, Packaging & Deployment' },
            ].map((f) => (
              <div key={f.key}>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  {f.label}
                </label>
                <textarea
                  rows={3}
                  value={String(specs.software[f.key as keyof typeof specs.software] || '')}
                  onChange={(e) =>
                    setSpecs((p) => ({ ...p, software: { ...p.software, [f.key]: e.target.value } }))
                  }
                  className="w-full px-3 py-2 rounded-lg text-xs border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Dev Tools & AI-Assisted Coding Log with Secret Protection */}
        <div
          className="p-4 rounded-xl border space-y-3"
          style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
                AI-Assisted Development & Verification Log
              </h3>
              <p className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                Tracks AI prompts, generated changes, validation checks & accept/reject decisions separately from verified facts.
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--pr-error)' }}>
              <ShieldAlert size={13} /> Never paste API keys, tokens, or passwords
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
            <select
              value={aiTool}
              onChange={(e) => setAiTool(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            >
              {COMMON_DEV_TOOL_SUGGESTIONS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={aiPurpose}
              onChange={(e) => setAiPurpose(e.target.value)}
              placeholder="Task / Purpose"
              className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <select
              value={aiDecision}
              onChange={(e) => setAiDecision(e.target.value as typeof aiDecision)}
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            >
              <option value="accepted">Decision: Accepted</option>
              <option value="modified">Decision: Modified</option>
              <option value="rejected">Decision: Rejected</option>
              <option value="pending">Decision: Pending</option>
            </select>
            <input
              type="text"
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder="Prompt summary (no secrets)..."
              className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <input
              type="text"
              value={aiOutput}
              onChange={(e) => setAiOutput(e.target.value)}
              placeholder="Generated changes / validation outcome..."
              className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <select
              value={aiValidation}
              onChange={(e) => setAiValidation(e.target.value as typeof aiValidation)}
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            >
              <option value="verified">Validation: Verified</option>
              <option value="bugs_found">Validation: Bugs Found</option>
              <option value="rejected">Validation: Rejected</option>
              <option value="pending">Validation: Pending</option>
            </select>
            <input
              type="text"
              value={aiIssues}
              onChange={(e) => setAiIssues(e.target.value)}
              placeholder="Bugs or issues observed..."
              className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <button
              type="button"
              onClick={() => void addAiAssistLog()}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              Add AI Log
            </button>
          </div>

          {specs.software.aiAssistLogs.length > 0 && (
            <div className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
              {specs.software.aiAssistLogs.map((l) => (
                <div key={l.id} className="py-2 flex items-start justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                      {l.toolName} · {l.purpose}{' '}
                      <span className="font-mono text-[11px]" style={{ color: 'var(--pr-accent)' }}>
                        [{l.decision} · {l.validationStatus}]
                      </span>
                    </div>
                    {l.promptSummary && <div style={{ color: 'var(--pr-text-secondary)' }}>Prompt: {l.promptSummary}</div>}
                    {l.generatedSummary && <div style={{ color: 'var(--pr-text-muted)' }}>Result: {l.generatedSummary}</div>}
                    {l.issuesFound && <div style={{ color: 'var(--pr-error)' }}>Issues: {l.issuesFound}</div>}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const nextSpecs: ProjectDomainSpecs = {
                        ...specs,
                        software: {
                          ...specs.software,
                          aiAssistLogs: specs.software.aiAssistLogs.filter((x) => x.id !== l.id),
                        },
                      };
                      setSpecs(nextSpecs);
                      void saveSpecs(nextSpecs);
                    }}
                    style={{ color: 'var(--pr-error)' }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Releases & Software Tests */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl border space-y-3" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
            <h3 className="text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
              Releases & Versions ({versions.length})
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={verTag}
                onChange={(e) => setVerTag(e.target.value)}
                placeholder="Tag (e.g. v0.4.0)"
                className="px-2.5 py-1.5 rounded-lg text-xs border"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
              <input
                type="text"
                value={verCommit}
                onChange={(e) => setVerCommit(e.target.value)}
                placeholder="Commit hash (opt)"
                className="px-2.5 py-1.5 rounded-lg text-xs border"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
              <input
                type="text"
                value={verTitle}
                onChange={(e) => setVerTitle(e.target.value)}
                placeholder="Release title"
                className="col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
              <input
                type="text"
                value={verSummary}
                onChange={(e) => setVerSummary(e.target.value)}
                placeholder="Release notes summary"
                className="col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
              <button
                type="button"
                onClick={() => void addVersion()}
                className="col-span-2 px-3 py-1.5 rounded-lg text-xs font-semibold"
                style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
              >
                Add Release Version
              </button>
            </div>
            {versions.length > 0 && (
              <div className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
                {versions.map((v) => (
                  <div key={v.id} className="py-2 flex items-start justify-between gap-2 text-xs">
                    <div>
                      <span className="font-mono font-bold" style={{ color: 'var(--pr-accent)' }}>{v.versionTag}</span>{' '}
                      <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>{v.title}</span>
                      {v.commitRef && <span className="ml-2 font-mono text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>({v.commitRef})</span>}
                      {v.summary && <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>{v.summary}</p>}
                    </div>
                    <button type="button" onClick={() => void deleteVersion(v.id)} style={{ color: 'var(--pr-error)' }}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="p-4 rounded-xl border space-y-3" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
            <h3 className="text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
              Software Verification Tests ({swTests.length})
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={testName}
                onChange={(e) => setTestName(e.target.value)}
                placeholder="Test suite / case name"
                className="col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
              <input
                type="text"
                value={testExpected}
                onChange={(e) => setTestExpected(e.target.value)}
                placeholder="Expected behavior"
                className="px-2.5 py-1.5 rounded-lg text-xs border"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
              <input
                type="text"
                value={testMeasured}
                onChange={(e) => setTestMeasured(e.target.value)}
                placeholder="Observed outcome"
                className="px-2.5 py-1.5 rounded-lg text-xs border"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
              <select
                value={testStatus}
                onChange={(e) => setTestStatus(e.target.value as typeof testStatus)}
                className="px-2.5 py-1.5 rounded-lg text-xs border"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              >
                <option value="passed">Passed</option>
                <option value="failed">Failed</option>
                <option value="partial">Partial</option>
                <option value="pending">Pending</option>
              </select>
              <button
                type="button"
                onClick={() => void addTestResult('software', 'unit')}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold"
                style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
              >
                Record Software Test
              </button>
            </div>
            {swTests.length > 0 && (
              <div className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
                {swTests.map((t) => (
                  <div key={t.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>{t.name}</span>{' '}
                      <span className="text-[11px] uppercase font-mono" style={{ color: t.status === 'passed' ? 'var(--pr-success)' : 'var(--pr-error)' }}>
                        [{t.status}]
                      </span>
                      {(t.expectedValue || t.measuredValue) && (
                        <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                          Expected: {t.expectedValue || '—'} · Observed: {t.measuredValue || '—'}
                        </div>
                      )}
                    </div>
                    <button type="button" onClick={() => void deleteTest(t.id)} style={{ color: 'var(--pr-error)' }}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // --- AI / ML MODEL WORKSPACE ---
  if (section === 'aiml') {
    const aiExps = experiments.filter((e) => e.domain === 'aiml');
    return (
      <div className="space-y-5">
        <div
          className="p-5 rounded-xl border space-y-4"
          style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
                <Bot size={15} style={{ color: 'var(--pr-accent)' }} /> AI / Machine Learning Model Specification
              </h2>
              <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
                Separate dataset splits, hyperparameters, checkpoints, FAR/FRR metrics & reproducible experiments. Never invent metrics.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <label className="text-xs flex items-center gap-1.5 cursor-pointer" style={{ color: 'var(--pr-text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={Boolean(specs.aiml.wakeWordMode)}
                  onChange={(e) =>
                    setSpecs((p) => ({
                      ...p,
                      aiml: { ...p.aiml, wakeWordMode: e.target.checked },
                    }))
                  }
                />
                Wake-Word / Audio Trigger Mode
              </label>
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveSpecs()}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold"
                style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
              >
                {saving ? 'Saving...' : 'Save Model Specs'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[
              { key: 'architecture', label: 'Model Architecture' },
              { key: 'baseModel', label: 'Base / Pretrained Model' },
              { key: 'parameterCount', label: 'Parameter Count' },
              { key: 'trainSplit', label: 'Train Split' },
              { key: 'valSplit', label: 'Validation Split' },
              { key: 'testSplit', label: 'Held-out Test Split' },
            ].map((f) => (
              <div key={f.key}>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  {f.label}
                </label>
                <input
                  type="text"
                  value={String(specs.aiml[f.key as keyof typeof specs.aiml] || '')}
                  onChange={(e) =>
                    setSpecs((p) => ({ ...p, aiml: { ...p.aiml, [f.key]: e.target.value } }))
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[
              { key: 'problemFormulation', label: 'Problem Formulation & Loss Objective' },
              { key: 'intendedUse', label: 'Intended Use & Operational Envelope' },
              { key: 'datasetSources', label: 'Dataset Sources & Recording Conditions' },
              { key: 'datasetLicenses', label: 'Dataset Licenses & Provenance' },
              { key: 'preprocessing', label: 'Feature Extraction & Preprocessing' },
              { key: 'trainingConfig', label: 'Hyperparameters & Training Schedule' },
              { key: 'computeHardware', label: 'Compute & Target Inference Hardware' },
              { key: 'checkpointsNotes', label: 'Checkpoints & Export Format (ONNX / TFLite / PT)' },
            ].map((f) => (
              <div key={f.key}>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  {f.label}
                </label>
                <textarea
                  rows={2}
                  value={String(specs.aiml[f.key as keyof typeof specs.aiml] || '')}
                  onChange={(e) =>
                    setSpecs((p) => ({ ...p, aiml: { ...p.aiml, [f.key]: e.target.value } }))
                  }
                  className="w-full px-3 py-1.5 rounded-lg text-xs border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
              </div>
            ))}
          </div>

          {specs.aiml.wakeWordMode && specs.aiml.wakeWordConfig && (
            <div className="p-4 rounded-xl border space-y-2" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
              <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--pr-heading)' }}>
                Wake-Word / Audio Trigger Parameters
              </h3>
              <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
                {[
                  { key: 'triggerPhrase', label: 'Wake Word' },
                  { key: 'sampleRateHz', label: 'Sample Rate (Hz)' },
                  { key: 'windowMs', label: 'Window (ms)' },
                  { key: 'threshold', label: 'Score Threshold' },
                  { key: 'targetFar', label: 'Target FAR / hr' },
                  { key: 'targetFrr', label: 'Target FRR %' },
                ].map((f) => (
                  <div key={f.key}>
                    <label className="block text-[10px] font-semibold mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                      {f.label}
                    </label>
                    <input
                      type="text"
                      value={specs.aiml.wakeWordConfig![f.key as keyof typeof specs.aiml.wakeWordConfig]}
                      onChange={(e) =>
                        setSpecs((p) => ({
                          ...p,
                          aiml: {
                            ...p.aiml,
                            wakeWordConfig: { ...p.aiml.wakeWordConfig!, [f.key]: e.target.value },
                          },
                        }))
                      }
                      className="w-full px-2 py-1 rounded text-xs border"
                      style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Evaluation Metrics Table (Target vs Measured) */}
        <div className="p-4 rounded-xl border space-y-3" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
          <h3 className="text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
            Evaluation Metrics (Planned Target vs Measured Result)
          </h3>
          <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
            <input
              type="text"
              value={metricName}
              onChange={(e) => setMetricName(e.target.value)}
              placeholder="Metric (F1, FAR, Latency)"
              className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <select
              value={metricSplit}
              onChange={(e) => setMetricSplit(e.target.value as typeof metricSplit)}
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            >
              <option value="train">Train</option>
              <option value="validation">Validation</option>
              <option value="test">Test</option>
              <option value="benchmark">On-Device Benchmark</option>
            </select>
            <input
              type="text"
              value={metricTarget}
              onChange={(e) => setMetricTarget(e.target.value)}
              placeholder="Target"
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <input
              type="text"
              value={metricMeasured}
              onChange={(e) => setMetricMeasured(e.target.value)}
              placeholder="Measured (opt)"
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <button
              type="button"
              onClick={() => void addAiMetric()}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              Add Metric
            </button>
          </div>
          {specs.aiml.targetMetrics.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b text-left" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}>
                    <th className="py-2 pr-3">Metric</th>
                    <th className="py-2 pr-3">Split</th>
                    <th className="py-2 pr-3">Planned Target</th>
                    <th className="py-2 pr-3">Measured Verified</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
                  {specs.aiml.targetMetrics.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2 pr-3 font-semibold" style={{ color: 'var(--pr-heading)' }}>{m.metricName}</td>
                      <td className="py-2 pr-3 uppercase">{m.split}</td>
                      <td className="py-2 pr-3 font-mono-tabular">{m.targetValue || '—'} {m.unit}</td>
                      <td className="py-2 pr-3 font-mono-tabular font-semibold" style={{ color: m.measuredValue ? 'var(--pr-success)' : 'var(--pr-text-muted)' }}>
                        {m.measuredValue ? `${m.measuredValue} ${m.unit}` : 'Not measured'}
                      </td>
                      <td className="py-2 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            const nextSpecs: ProjectDomainSpecs = {
                              ...specs,
                              aiml: {
                                ...specs.aiml,
                                targetMetrics: specs.aiml.targetMetrics.filter((x) => x.id !== m.id),
                              },
                            };
                            setSpecs(nextSpecs);
                            void saveSpecs(nextSpecs);
                          }}
                          style={{ color: 'var(--pr-error)' }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* AI/ML Training Runs & Experiments */}
        <div className="p-4 rounded-xl border space-y-3" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
          <h3 className="text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
            Training Runs & Experiment Log ({aiExps.length})
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
            <input
              type="text"
              value={expTitle}
              onChange={(e) => setExpTitle(e.target.value)}
              placeholder="Run Name (e.g., Run-04 SpecAugment + Cosine)"
              className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <input
              type="text"
              value={expSeed}
              onChange={(e) => setExpSeed(e.target.value)}
              placeholder="Seed (e.g. 42)"
              className="px-2.5 py-1.5 rounded-lg text-xs border font-mono-tabular"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <select
              value={expStatus}
              onChange={(e) => setExpStatus(e.target.value as typeof expStatus)}
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            >
              <option value="completed">Completed</option>
              <option value="running">Running</option>
              <option value="planned">Planned</option>
              <option value="failed">Failed</option>
            </select>
            <input
              type="text"
              value={expHypothesis}
              onChange={(e) => setExpHypothesis(e.target.value)}
              placeholder="Hypothesis tested..."
              className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <input
              type="text"
              value={expConfigText}
              onChange={(e) => setExpConfigText(e.target.value)}
              placeholder="Hyperparams (lr=1e-3, batch=64)"
              className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <input
              type="text"
              value={expMetricsText}
              onChange={(e) => setExpMetricsText(e.target.value)}
              placeholder="Measured metrics (val_f1=0.94, far=0.2)"
              className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <input
              type="text"
              value={expOutcome}
              onChange={(e) => setExpOutcome(e.target.value)}
              placeholder="Observed outcome & conclusion..."
              className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <button
              type="button"
              onClick={() => void addExperiment('aiml')}
              className="md:col-span-4 px-3 py-1.5 rounded-lg text-xs font-semibold"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              Record Experiment Run
            </button>
          </div>
          {aiExps.length > 0 && (
            <div className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
              {aiExps.map((e) => (
                <div key={e.id} className="py-2 flex items-start justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                      {e.title}{' '}
                      <span className="font-mono text-[11px]" style={{ color: 'var(--pr-accent)' }}>
                        [{e.status}{e.seedValue ? ` · seed ${e.seedValue}` : ''}]
                      </span>
                    </div>
                    {e.hypothesis && <div style={{ color: 'var(--pr-text-secondary)' }}>Hypothesis: {e.hypothesis}</div>}
                    <div className="font-mono text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                      Config: {JSON.stringify(e.configJson)} · Metrics: {JSON.stringify(e.metricsJson)}
                    </div>
                    {e.outcomeSummary && <div style={{ color: 'var(--pr-text-primary)' }}>Outcome: {e.outcomeSummary}</div>}
                  </div>
                  <button type="button" onClick={() => void deleteExperiment(e.id)} style={{ color: 'var(--pr-error)' }}>
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // --- SIMULATION WORKSPACE ---
  const simExps = experiments.filter((e) => e.domain === 'simulation');
  const simComparisons = tests.filter((t) => t.domain === 'simulation');
  return (
    <div className="space-y-5">
      <div
        className="p-5 rounded-xl border space-y-4"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
              <LineChart size={15} style={{ color: 'var(--pr-accent)' }} /> Simulation Theory, Solvers & Parameters
            </h2>
            <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
              Assumptions, governing equations, solver setup, input sweeps & cross-domain validation against physical hardware.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={() => void saveSpecs()}
            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold"
            style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
          >
            {saving ? 'Saving...' : 'Save Simulation Specs'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {[
            { key: 'simulatorName', label: 'Simulator / Environment (MATLAB, LTspice...)' },
            { key: 'simulatorVersion', label: 'Simulator Version' },
            { key: 'solverSettings', label: 'Solver, Step Size & Tolerances' },
          ].map((f) => (
            <div key={f.key}>
              <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                {f.label}
              </label>
              <input
                type="text"
                value={String(specs.simulation[f.key as keyof typeof specs.simulation] || '')}
                onChange={(e) =>
                  setSpecs((p) => ({ ...p, simulation: { ...p.simulation, [f.key]: e.target.value } }))
                }
                className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[
            { key: 'objective', label: 'Simulation Objective' },
            { key: 'theory', label: 'Underlying Theory' },
            { key: 'assumptions', label: 'Modeling Assumptions & Simplifications' },
            { key: 'mathModels', label: 'Mathematical Equations / Plant Model' },
            { key: 'inputSignals', label: 'Input Signals & Boundary Stimuli' },
            { key: 'interpretation', label: 'Result Interpretation' },
            { key: 'limitations', label: 'Model Limitations & Error Sources' },
          ].map((f) => (
            <div key={f.key} className={f.key === 'limitations' ? 'md:col-span-2' : ''}>
              <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                {f.label}
              </label>
              <textarea
                rows={2}
                value={String(specs.simulation[f.key as keyof typeof specs.simulation] || '')}
                onChange={(e) =>
                  setSpecs((p) => ({ ...p, simulation: { ...p.simulation, [f.key]: e.target.value } }))
                }
                className="w-full px-3 py-1.5 rounded-lg text-xs border"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
            </div>
          ))}
        </div>
      </div>

      {/* Simulation Parameters Table */}
      <div className="p-4 rounded-xl border space-y-3" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
        <h3 className="text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
          Simulation Parameters ({specs.simulation.parameters.length})
        </h3>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
          <input
            type="text"
            value={paramName}
            onChange={(e) => setParamName(e.target.value)}
            placeholder="Parameter (e.g. Kp, R_load)"
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="text"
            value={paramVal}
            onChange={(e) => setParamVal(e.target.value)}
            placeholder="Value / Sweep"
            className="px-2.5 py-1.5 rounded-lg text-xs border font-mono-tabular"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="text"
            value={paramUnit}
            onChange={(e) => setParamUnit(e.target.value)}
            placeholder="Unit (Ohm, Hz, ms)"
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="text"
            value={paramNotes}
            onChange={(e) => setParamNotes(e.target.value)}
            placeholder="Notes"
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <button
            type="button"
            onClick={() => void addSimParam()}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1"
            style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
          >
            <Plus size={12} /> Add Param
          </button>
        </div>
        {specs.simulation.parameters.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b text-left" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}>
                  <th className="py-2 pr-3">Parameter</th>
                  <th className="py-2 pr-3">Value</th>
                  <th className="py-2 pr-3">Unit</th>
                  <th className="py-2 pr-3">Notes</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
                {specs.simulation.parameters.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 pr-3 font-semibold" style={{ color: 'var(--pr-heading)' }}>{p.name}</td>
                    <td className="py-2 pr-3 font-mono-tabular">{p.value}</td>
                    <td className="py-2 pr-3">{p.unit || '—'}</td>
                    <td className="py-2 pr-3">{p.notes || '—'}</td>
                    <td className="py-2 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          const nextSpecs: ProjectDomainSpecs = {
                            ...specs,
                            simulation: {
                              ...specs.simulation,
                              parameters: specs.simulation.parameters.filter((x) => x.id !== p.id),
                            },
                          };
                          setSpecs(nextSpecs);
                          void saveSpecs(nextSpecs);
                        }}
                        style={{ color: 'var(--pr-error)' }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Theoretical vs Simulated vs Physical Hardware Measured Table */}
      <div className="p-4 rounded-xl border space-y-3" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
        <div className="flex items-center gap-2">
          <FlaskConical size={15} style={{ color: 'var(--pr-accent)' }} />
          <h3 className="text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
            Theoretical vs Simulated vs Physical Hardware Measured ({simComparisons.length})
          </h3>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
          <input
            type="text"
            value={testName}
            onChange={(e) => setTestName(e.target.value)}
            placeholder="Quantity (e.g., Settling Time)"
            className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="text"
            value={testTheoretical}
            onChange={(e) => setTestTheoretical(e.target.value)}
            placeholder="Theoretical"
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="text"
            value={testSimulated}
            onChange={(e) => setTestSimulated(e.target.value)}
            placeholder="Simulated"
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="text"
            value={testMeasured}
            onChange={(e) => setTestMeasured(e.target.value)}
            placeholder="Hardware Measured"
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <button
            type="button"
            onClick={() => void addTestResult('simulation', 'theory_sim_hw_compare')}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold"
            style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
          >
            Add Comparison
          </button>
        </div>

        {simComparisons.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b text-left" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}>
                  <th className="py-2 pr-3">Metric</th>
                  <th className="py-2 pr-3">Theoretical</th>
                  <th className="py-2 pr-3">Simulated</th>
                  <th className="py-2 pr-3">Physical Measured</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
                {simComparisons.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2 pr-3 font-semibold" style={{ color: 'var(--pr-heading)' }}>{c.name}</td>
                    <td className="py-2 pr-3 font-mono-tabular">{c.theoreticalValue || '—'} {c.unit}</td>
                    <td className="py-2 pr-3 font-mono-tabular">{c.simulatedValue || '—'} {c.unit}</td>
                    <td className="py-2 pr-3 font-mono-tabular font-semibold">{c.measuredValue || 'Not measured'} {c.unit}</td>
                    <td className="py-2 pr-3 uppercase font-mono">{c.status}</td>
                    <td className="py-2 text-right">
                      <button type="button" onClick={() => void deleteTest(c.id)} style={{ color: 'var(--pr-error)' }}>
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Simulation Runs */}
      <div className="p-4 rounded-xl border space-y-3" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
        <h3 className="text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
          Simulation Runs ({simExps.length})
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <input
            type="text"
            value={expTitle}
            onChange={(e) => setExpTitle(e.target.value)}
            placeholder="Run Title (e.g. Step Response Sweep 2)"
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="text"
            value={expMetricsText}
            onChange={(e) => setExpMetricsText(e.target.value)}
            placeholder="Outputs (overshoot=4.2%, phase_margin=58deg)"
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <button
            type="button"
            onClick={() => void addExperiment('simulation')}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold"
            style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
          >
            Log Simulation Run
          </button>
        </div>
        {simExps.length > 0 && (
          <div className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
            {simExps.map((e) => (
              <div key={e.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>{e.title}</span>{' '}
                  <span className="font-mono text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                    {JSON.stringify(e.metricsJson)}
                  </span>
                </div>
                <button type="button" onClick={() => void deleteExperiment(e.id)} style={{ color: 'var(--pr-error)' }}>
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
