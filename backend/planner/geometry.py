from bisect import bisect_left, bisect_right
from dataclasses import dataclass
from itertools import accumulate, pairwise
from math import asin, cos, hypot, radians, sin, sqrt

Point = tuple[float, float]  # longitude, latitude (GeoJSON order)


def distance(a: Point, b: Point) -> float:
    lon_a, lat_a, lon_b, lat_b = map(radians, (*a, *b))
    value = sin((lat_b - lat_a) / 2) ** 2 + cos(lat_a) * cos(lat_b) * sin((lon_b - lon_a) / 2) ** 2
    return 3958.76 * 2 * asin(min(1, sqrt(value)))


def cumulative(values):
    return tuple(accumulate(values, initial=0.0))


@dataclass(frozen=True)
class Route:
    name: str
    points: tuple[Point, ...]
    miles: tuple[float, ...]
    seconds: tuple[float, ...]

    @property
    def length(self):
        return self.miles[-1]

    @property
    def duration(self):
        return self.seconds[-1]

    def at(self, mile: float) -> tuple[Point, float]:
        if mile <= 0:
            return self.points[0], 0.0
        if mile >= self.length:
            return self.points[-1], self.duration
        index = bisect_left(self.miles, mile, lo=1)
        before = index - 1
        fraction = (mile - self.miles[before]) / (self.miles[index] - self.miles[before])
        a, b = self.points[before], self.points[index]
        point = (a[0] + fraction * (b[0] - a[0]), a[1] + fraction * (b[1] - a[1]))
        return point, self.seconds[before] + fraction * (self.seconds[index] - self.seconds[before])

    def section(self, start: float, end: float) -> list[Point]:
        first = bisect_right(self.miles, start)
        last = bisect_left(self.miles, end)
        return [self.at(start)[0], *self.points[first:last], self.at(end)[0]]


def checkpoint_miles(total: float, interval: int) -> list[float]:
    return [0.0, *(float(mile) for mile in range(interval, int(total) + 1, interval) if mile < total - 1e-7), total]


def checkpoint_spans(miles: list[float]):
    boundaries = [miles[0], *((left + right) / 2 for left, right in pairwise(miles)), miles[-1]]
    return pairwise(boundaries)


def simplify(points: list[Point], tolerance: float = 0.00012) -> list[Point]:
    """Simplify display geometry after cutting at exact risk boundaries."""
    keep = {0, len(points) - 1}
    ranges = [(0, len(points) - 1)]
    while ranges:
        first, last = ranges.pop()
        ax, ay = points[first]
        bx, by = points[last]
        dx, dy = bx - ax, by - ay
        length_squared = dx * dx + dy * dy
        farthest, deviation = first, tolerance
        for index in range(first + 1, last):
            x, y = points[index]
            ratio = min(1, max(0, ((x - ax) * dx + (y - ay) * dy) / length_squared)) if length_squared else 0
            error = hypot(x - ax - dx * ratio, y - ay - dy * ratio)
            if error > deviation:
                farthest, deviation = index, error
        if farthest != first:
            keep.add(farthest)
            ranges.extend(((first, farthest), (farthest, last)))
    return [points[index] for index in sorted(keep)]
