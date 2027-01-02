"""Regression checks for the publication workflow's safety boundaries."""
from pathlib import Path
import unittest

WORKFLOW = (Path(__file__).resolve().parents[1] /
            '.github/workflows/publicar-codex.yml').read_text(encoding='utf-8')


class WorkflowResilienceTests(unittest.TestCase):
    def test_external_dispatch_and_manual_recovery(self):
        self.assertNotIn('schedule:', WORKFLOW)
        self.assertIn("if: github.ref == 'refs/heads/main'", WORKFLOW)
        self.assertIn('EXPECTED_PULSE_DATE: ${{ inputs.pulse_date }}', WORKFLOW)
        self.assertIn('workflow_dispatch:', WORKFLOW)
        self.assertIn("if: needs.preparar.outputs.exists != 'true'", WORKFLOW)

    def test_only_transient_sources_error_is_retried(self):
        self.assertIn('if [ "$resultado" = "blocked:sources_unavailable" ]; then', WORKFLOW)
        self.assertEqual(WORKFLOW.count('if ! pesquisar; then'), 2)
        self.assertIn('python3 "$RUNNER_TEMP/pulse-trusted.py" research-check', WORKFLOW)
        self.assertIn('python3 "$RUNNER_TEMP/pulse-trusted.py" render', WORKFLOW)

    def test_safety_and_history_controls_remain(self):
        self.assertIn('sandbox read-only', WORKFLOW)
        self.assertIn('persist-credentials: false', WORKFLOW)
        self.assertIn('cancel-in-progress: false', WORKFLOW)
        self.assertIn('pulse_head=$(git ls-remote origin refs/heads/main | cut -f1)', WORKFLOW)
        self.assertIn('git push origin HEAD:refs/heads/main', WORKFLOW)
        self.assertNotIn('git push --force', WORKFLOW)
        self.assertNotIn('continue-on-error: true', WORKFLOW)
        self.assertIn('codex_publicacao.py confirm', WORKFLOW)


if __name__ == '__main__':
    unittest.main()
