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
        },
    )


def about(request):
    styles = get_available_styles(include_cloud=True)
    return render(request, "main/main-about.html", {"styles": styles})


def contact(request):
    return render(request, "main/main-contact.html")
