"""공표 합계가 있으면 반올림된 세부 항목은 검증에만 사용한다."""


def approval_totals(values, *, agency):
    """NBS와 리얼미터의 국정평가 전체 행. 사례수는 호출자가 제외한다."""
    if len(values) < 4 or any(not 0 <= v <= 100 for v in values):
        return None
    pos, neg = sum(values[:2]), sum(values[2:4])
    if pos <= 0 or neg <= 0:
        return None

    if agency == "nbs":
        decimals = 0
        # 모름, T2, B2, [계]
        if len(values) < 5 or abs(pos + neg + values[4] - 100) > 3:
            return None
        layouts = [(5, 6, 4)]
    elif agency == "realmeter":
        decimals = 1
        if not 85 <= pos + neg <= 100.5:
            return None
        # 자체발표는 합계 뒤에, 일부 NESDC 등록본은 앞에 모름이 온다.
        layouts = [(4, 5, 6), (5, 6, 4)]
    else:
        raise ValueError(agency)

    unit = 10 ** -decimals + 1e-8
    if agency == "realmeter" and (len(values) == 6 or (len(values) == 7 and values[6] == 100)):
        if abs(values[4] - pos) <= unit and abs(values[5] - neg) <= unit:
            return {"positive": float(values[4]), "negative": float(values[5])}
    if len(values) >= 7:
        for p, n, unknown in layouts:
            if (abs(values[p] - pos) <= unit and abs(values[n] - neg) <= unit
                    and abs(values[p] + values[n] + values[unknown] - 100) <= unit):
                return {"positive": float(values[p]), "negative": float(values[n])}
        return None

    # 집계 열이 없는 옛 표만 재합산한다. 열이 잘린 경우는 제외한다.
    if len(values) == 6 and values[5] != 100:
        return None
    if len(values) >= 5 and abs(pos + neg + values[4] - 100) > 3 * unit:
        return None
    return {"positive": round(float(pos), decimals), "negative": round(float(neg), decimals)}
