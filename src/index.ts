import { error, setFailed, setOutput } from '@actions/core';
import { exec, ExecListeners } from '@actions/exec';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchFossaCli } from './download-cli.js';
import {
  CONTAINER,
  FOSSA_API_KEY,
  RUN_TESTS,
  ANALYZE_BEFORE_TEST,
  TEST_DIFF_REV,
  ENDPOINT,
  BRANCH,
  PROJECT,
  TEAM,
  POLICY,
  CONFIG,
  DEBUG,
  REPORT_FORMAT,
  WORKING_DIRECTORY,
} from './config.js';

// Github doesn't always collect exit codes correctly, so we check output
const failedRegex = /(A fatal error occurred|Test failed\. Number of issues found)/;

export async function analyze(): Promise<void> {
  const getEndpointArgs = (): string[] => !ENDPOINT ? [] : [
    '--endpoint',
    ENDPOINT,
  ];
  const getBranchArgs = (): string[] => !BRANCH ? [] : [
    '--branch',
    BRANCH,
  ];
  const getProjectArgs = (): string[] => !PROJECT ? [] : [
    '--project',
    PROJECT,
  ];
  const getTeamArgs = (): string[] => !TEAM ? [] : [
    '--team',
    TEAM,
  ];
  const getPolicyArgs = (): string[] => !POLICY ? [] : [
    '--policy',
    POLICY,
  ];
  const getConfigPath = (): string[] => !CONFIG ? [] : [
    '--config',
    CONFIG,
  ];

  const getArgs = (cmd: string[]) => [
    CONTAINER ? 'container' : null,
    ...cmd,
    ...getEndpointArgs(),
    ...getBranchArgs(),
    ...getProjectArgs(),
    ...getTeamArgs(),
    ...getPolicyArgs(),
    ...getConfigPath(),
    DEBUG ? '--debug' : null,
  ].filter(arg => arg);

  // Setup listeners
  let output;
  const collectOutput = (data: Buffer) => {
    output += data.toString();
  };

  const listeners: ExecListeners = {
    stdout: collectOutput,
    stderr: collectOutput,
  };

  // Collect default options: Env and listeners
  const PATH = process.env.PATH || '';
  // eslint-disable-next-line @typescript-eslint/naming-convention
  const defaultOptions = { env: { ...process.env, PATH, FOSSA_API_KEY }, cwd: WORKING_DIRECTORY, listeners };

  if (!RUN_TESTS || ANALYZE_BEFORE_TEST) {
    output = '';
    const exitCode = await exec('fossa', [...getArgs(['analyze']), CONTAINER], defaultOptions);

    // Check output or exitCode
    if (exitCode !== 0 || output.match(failedRegex)) {
      throw new Error(`FOSSA failed to scan`);
    }
  }

  if (RUN_TESTS) {
    output = '';
    const args = [...getArgs(['test']), CONTAINER];

    if (TEST_DIFF_REV && TEST_DIFF_REV !== '') {
      args.push('--diff', TEST_DIFF_REV);
    }

    const exitCode = await exec('fossa', args, defaultOptions);

    // Check output or exitCode
    if (exitCode !== 0 || output.match(failedRegex)) {
      throw new Error(`Fossa tests failed`);
    }
  }
}

export async function report(): Promise<void> {
  const getEndpointArgs = (): string[] => !ENDPOINT ? [] : [
    '--endpoint',
    ENDPOINT,
  ];
  const getProjectArgs = (): string[] => !PROJECT ? [] : [
    '--project',
    PROJECT,
  ];
  const getFormatArgs = (): string[] => !REPORT_FORMAT ? [] : [
    '--format',
    REPORT_FORMAT,
  ];

  const getArgs = (cmd: string[]) => [
    ...cmd,
    ...getEndpointArgs(),
    ...getProjectArgs(),
    ...getFormatArgs(),
    DEBUG ? '--debug' : null,
  ].filter(arg => arg);

  // Setup listeners
  let stdout = '';
  let stderr = '';
  const collectStdout = (data: Buffer) => {
    stdout += data.toString();
  };
  const collectStderr = (data: Buffer) => {
    stderr += data.toString();
  };

  const listeners: ExecListeners = {
    stdout: collectStdout,
    stderr: collectStderr,
  };

  // Collect default options: Env and listeners
  const PATH = process.env.PATH || '';
  // eslint-disable-next-line @typescript-eslint/naming-convention
  const defaultOptions = { env: { ...process.env, PATH, FOSSA_API_KEY }, cwd: WORKING_DIRECTORY, listeners };
  const exitCode = await exec('fossa', getArgs(['report', 'attribution']), defaultOptions);

  // Check output or exitCode
  if (exitCode !== 0 || stderr.match(failedRegex)) {
    throw new Error(`FOSSA failed to scan`);
  }

  setOutput('report', stdout);

  // Large reports exceed GitHub's expression size limit when read via `outputs.report`,
  // so also write the report to disk and expose its path.
  // Unique dir per invocation so multiple generate-report steps in one job don't overwrite each other.
  const reportDir = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'fossa-report-'));
  const reportFile = join(reportDir, `fossa-report.${REPORT_FORMAT || 'txt'}`);
  writeFileSync(reportFile, stdout);
  setOutput('report-file', reportFile);
}

async function run() {
  try {
    await fetchFossaCli();
  } catch (e) {
    error(`There was an error fetching FOSSA CLI. ${e}`);
  }

  try {
    await analyze();
    if (REPORT_FORMAT?.length) {
      await report();
    }
  } catch (e) {
    setFailed(e);
  }
}

run();
