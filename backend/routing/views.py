import logging
import uuid

from django.core.cache import cache
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle

from .heatmap import build_heatmap
from .planner import plan_trip
from .providers import ProviderError, geocode
from .serializers import PlanRequestSerializer

log = logging.getLogger(__name__)
TRIP_TTL = 3600


class PlanThrottle(AnonRateThrottle):
    scope = "plan"


@api_view(["GET"])
def geocode_view(request):
    q = request.query_params.get("q", "").strip()
    if len(q) < 2:
        return Response({"results": []})
    try:
        return Response({"results": geocode(q[:200])})
    except ProviderError as exc:
        return Response({"detail": str(exc)}, status=502)


@api_view(["POST"])
@throttle_classes([PlanThrottle])
def plan_view(request):
    ser = PlanRequestSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    d = ser.validated_data
    origin = (d["origin"]["lon"], d["origin"]["lat"])
    destination = (d["destination"]["lon"], d["destination"]["lat"])
    try:
        result = plan_trip(origin, destination, d["departure"], d["load_lb"], d["interval_mi"])
    except ProviderError as exc:
        return Response({"detail": str(exc)}, status=502)

    # The heatmap is fetched separately so routes appear on screen first.
    trip_id = uuid.uuid4().hex
    cache.set(f"trip:{trip_id}", {
        "geometry": [r["geometry"] for r in result["routes"]],
        "departure": d["departure"],
        "load_lb": d["load_lb"],
    }, TRIP_TTL)
    return Response({"trip_id": trip_id, "departure": d["departure"].isoformat(), **result})


@api_view(["GET"])
def heatmap_view(request, trip_id):
    trip = cache.get(f"trip:{trip_id}")
    if trip is None:
        return Response({"detail": "Trip expired. Please plan again."}, status=404)
    try:
        return Response(build_heatmap(trip["geometry"], trip["departure"], trip["load_lb"]))
    except ProviderError as exc:
        return Response({"detail": str(exc)}, status=502)


@api_view(["GET"])
def health_view(request):
    return Response({"ok": True})
