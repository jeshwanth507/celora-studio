import logging
import sys
from datetime import timedelta
from django.apps import AppConfig

logger = logging.getLogger(__name__)


class UserappConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "userapp"

    def ready(self):
        """P0 #4: Recover orphaned queued/running jobs left behind by a Render deploy or restart."""
        skip_cmds = {"makemigrations", "migrate", "collectstatic", "test", "shell", "check", "dbshell"}
        if any(cmd in sys.argv for cmd in skip_cmds):
            return
        try:
            from django.utils import timezone
            from userapp.models import AiUsageEvent, ConversionJob

            cutoff = timezone.now() - timedelta(minutes=15)
            stale_job_ids = list(
                ConversionJob.objects.filter(
                    status__in=("queued", "running"),
                    created_at__lt=cutoff,
                ).values_list("job_id", flat=True)
            )
            recovered = ConversionJob.objects.filter(job_id__in=stale_job_ids).update(
                status="error",
                percent=100,
                stage="Interrupted by server restart",
                error="The server restarted while this job was running. Please try again.",
            )
            if stale_job_ids:
                AiUsageEvent.objects.filter(job_id__in=stale_job_ids, status="reserved").update(
                    status="failed", completed_at=timezone.now()
                )
            if recovered:
                logger.info("Recovered %d orphaned conversion job(s) on startup.", recovered)
        except Exception:
            # DB may not be migrated yet during initial boot
            pass
