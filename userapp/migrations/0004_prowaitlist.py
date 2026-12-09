from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("userapp", "0003_security_jobs_ownership"),
    ]

    operations = [
        migrations.CreateModel(
            name="ProWaitlist",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("email", models.EmailField(db_index=True, max_length=254, unique=True)),
                ("plan", models.CharField(default="monthly", max_length=24)),
                ("source", models.CharField(default="web_photo_edit", max_length=40)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={
                "db_table": "pro_waitlist",
            },
        ),
    ]
