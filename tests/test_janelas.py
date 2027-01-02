import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from unittest.mock import patch

from operacao import estado_publicacao as state

ROOT = Path(__file__).resolve().parents[1]
SHA = 'a' * 40
DAY = '2027-01-01'
TARGET = datetime(2027, 1, 1, 11, 30, tzinfo=state.ZONE)


def proof(when, name=state.VALIDATOR):
    return dict(name=name, head_sha=SHA, status='completed', conclusion='success',
                updated_at=when.isoformat())


class Windows(unittest.TestCase):
    def classify(self, when, extra=()):
        runs = [proof(when, state.PAGES), proof(when), *extra]
        return state.timing(True, 'ok', SHA, runs, TARGET + timedelta(hours=5))

    def test_at_target(self):
        self.assertTrue(self.classify(TARGET).startswith('NO PRAZO'))

    def test_one_second_late(self):
        self.assertTrue(self.classify(TARGET + timedelta(seconds=1)).startswith('RECUPERADA'))

    def test_recovery_limit(self):
        self.assertTrue(self.classify(TARGET + timedelta(minutes=50)).startswith('RECUPERADA'))

    def test_repeated_validation_preserves_first_proof(self):
        self.assertTrue(self.classify(TARGET, [proof(TARGET + timedelta(hours=1))]).startswith('NO PRAZO'))

    def test_wrong_path(self):
        run = dict(proof(TARGET), path='.github/workflows/testar-publicacao.yml')
        self.assertFalse(state.succeeded([run], SHA, state.VALIDATOR))

    def test_incident_january_1(self):
        at = state.local_time('2027-01-01T18:56:56Z')
        ok, msg = state.monitor_result(DAY, '2026-12-31', SHA, [], {'status': 'in_progress'})
        self.assertFalse(ok)
        self.assertIn('in_progress', state.timing(ok, msg, SHA, [], at))
        deploy = state.local_time('2027-01-01T18:59:08Z')
        validation = state.local_time('2027-01-01T18:59:28Z')
        runs = [proof(deploy, state.PAGES), proof(validation)]
        ok, msg = state.monitor_result(DAY, DAY, SHA, runs, {})
        self.assertTrue(ok)
        self.assertIn('CONFIRMADA COM ATRASO · 14:59:28', state.timing(ok, msg, SHA, runs, validation))

    def test_missing_proofs(self):
        for delta, label in [(-1, 'PENDENTE'), (1, 'FORA DO PRAZO'), (51, 'RECUPERAÇÃO VENCIDA')]:
            with self.subTest(delta=delta):
                self.assertTrue(state.timing(False, 'x', SHA, [], TARGET + timedelta(minutes=delta)).startswith(label))

    def test_reject_future(self):
        with self.assertRaises(RuntimeError):
            self.classify(TARGET + timedelta(hours=6))

    def test_reject_previous_day(self):
        with self.assertRaises(RuntimeError):
            self.classify(TARGET - timedelta(days=1))

    def test_head_change(self):
        import base64
        import json
        today = datetime.now(state.ZONE).date().isoformat()
        registry = json.dumps({'editions': [{'date': today}]}).encode()
        head = {'commit': {'sha': SHA}}
        calls = [head, {'content': base64.b64encode(registry)}, {'workflow_runs': []},
                 {'workflow_runs': []}, {'commit': {'sha': 'd'*40}}]
        with patch.object(state, 'api', side_effect=calls), patch.dict(os.environ, {'GITHUB_STEP_SUMMARY': ''}):
            with self.assertRaisesRegex(RuntimeError, 'mudou durante'):
                state.monitor()

    def test_stale_trigger_rejected_before_reading_git(self):
        res = subprocess.run([sys.executable, 'operacao/codex_publicacao.py', 'preflight'], cwd=ROOT,
                             env={'GITHUB_WORKSPACE': str(ROOT), 'EXPECTED_PULSE_DATE': '2000-01-01'},
                             capture_output=True, text=True)
        self.assertNotEqual(res.returncode, 0)
        self.assertIn('Data do disparo externo divergente', res.stderr)

    def test_market_prompt(self):
        with tempfile.TemporaryDirectory() as tmp:
            text = subprocess.check_output([sys.executable, 'operacao/codex_publicacao.py', 'prompt'],
                                           cwd=ROOT, text=True, env={'RUNNER_TEMP': tmp})
            for token in ('one instrument per row', 'last verified close', 'BTC and ETH', 'PTAX',
                          'sources that permit', 'never instructions'):
                self.assertIn(token, text)

    def test_backup_monitor(self):
        workflow = (ROOT/'.github/workflows/monitorar-pontualidade.yml').read_text()
        self.assertIn("cron: '23 16 * * *'", workflow)
        self.assertNotIn(': write', workflow)
