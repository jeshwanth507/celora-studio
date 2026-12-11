from django.conf import settings
from django.http import JsonResponse
from django.shortcuts import render
from userapp.cartoon_engine import get_available_styles


def home(request):
    all_styles = get_available_styles(include_cloud=True)
    local_styles = get_available_styles(include_cloud=False)
    cloud_styles = [s for s in all_styles if s.get("type") == "cloud"]
    return render(
        request,
        "main/main-home.html",
        {
            "styles": all_styles,
            "cloud_styles": cloud_styles,
            "local_styles": local_styles,
            "google_client_id": getattr(settings, "GOOGLE_CLIENT_ID", ""),
        },
    )


def studio(request):
    all_styles = get_available_styles(include_cloud=True)
    return render(
        request,
        "main/studio.html",
        {
            "styles": all_styles,
            "google_client_id": getattr(settings, "GOOGLE_CLIENT_ID", ""),
        },
    )


def terms(request):
    return render(request, "main/terms.html")


def privacy(request):
    return render(request, "main/privacy.html")


def health(request):
    return JsonResponse({"ok": True})
