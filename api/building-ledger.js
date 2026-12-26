const SERVICE_BASE_URL = "https://apis.data.go.kr/1613000/BldRgstHubService";

function pad4(value, fallback = "0") {
  const raw = String(value ?? fallback).trim();
  if (!raw) return String(fallback).padStart(4, "0");
  return raw.padStart(4, "0");
}

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function normalizeItems(data) {
  const item = data?.response?.body?.items?.item;
  if (!item) return [];
  return Array.isArray(item) ? item : [item];
}

export function makeSummary(item) {
  if (!item) return null;

  const parkingParts = [item.indrMechUtcnt,item.oudrMechUtcnt,item.indrAutoUtcnt,item.oudrAutoUtcnt];
  const parkingConfirmed = parkingParts.every(v=>/^\d+$/u.test(String(v??'').trim()));
  const parkingCount = parkingParts.reduce((sum,v)=>sum+toNumber(v),0);

  return {
    대지위치: item.platPlc || "",
    도로명주소: item.newPlatPlc || "",
    건물명: item.bldNm || "",
    주용도: item.mainPurpsCdNm || "",
    구조: item.strctCdNm || "",
    사용승인일: item.useAprDay || "",
    지상층수: item.grndFlrCnt || "",
    지하층수: item.ugrndFlrCnt ?? "",
    연면적: item.totArea || "",
    건축면적: item.archArea || "",
    대지면적: item.platArea || "",
    용적률산정연면적: item.vlRatEstmTotArea || "",
    세대수: item.hhldCnt || "",
    가구수: item.fmlyCnt || "",
    주차대수: parkingConfirmed ? String(parkingCount) : "",
    건폐율: item.bcRat || "",
    용적률: item.vlRat || ""
  };
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({
      ok: false,
      message: "GET 방식만 지원합니다."
    });
  }

  try {
    const configuredKey = String(process.env.BUILDING_HUB_API_KEY || "").trim();
    // URLSearchParams encodes the key exactly once; accept portal encoded or decoded keys.
    let apiKey = configuredKey;
    if (/%[0-9a-f]{2}/i.test(configuredKey)) {
      try { apiKey = decodeURIComponent(configuredKey); } catch { /* keep original */ }
    }

    if (!apiKey) {
      return res.status(500).json({
        ok: false,
        message: "BUILDING_HUB_API_KEY 환경변수가 없습니다."
      });
    }

    const {
      admCd,
      sigunguCd: inputSigunguCd,
      bjdongCd: inputBjdongCd,
      platGbCd: inputPlatGbCd,
      mtYn,
      bun: inputBun,
      ji: inputJi,
      lnbrMnnm,
      lnbrSlno,
      pageNo = "1",
      numOfRows = "10"
    } = req.query;

    let sigunguCd = inputSigunguCd;
    let bjdongCd = inputBjdongCd;

    if ((!sigunguCd || !bjdongCd) && typeof admCd === "string" && /^\d{10}$/.test(admCd)) {
      sigunguCd ||= admCd.slice(0, 5);
      bjdongCd ||= admCd.slice(5);
    }

    const bun = pad4(inputBun || lnbrMnnm);
    const ji = pad4(inputJi || lnbrSlno || "0");
    const platGbCd = inputPlatGbCd || (String(mtYn) === "1" ? "1" : "0");

    if (!/^\d{5}$/.test(String(sigunguCd || "")) ||
        !/^\d{5}$/.test(String(bjdongCd || "")) ||
        !/^\d{4}$/.test(bun) || bun === "0000" ||
        !/^\d{4}$/.test(ji) || !/^[012]$/.test(String(platGbCd))) {
      return res.status(400).json({
        ok: false,
        message: "조회에 필요한 값이 부족합니다. admCd 또는 sigunguCd/bjdongCd, bun 또는 lnbrMnnm 값이 필요합니다.",
        example1: "/api/building-ledger?admCd=4719011700&lnbrMnnm=991&lnbrSlno=4&mtYn=0",
        example2: "/api/building-ledger?sigunguCd=47190&bjdongCd=11700&bun=0991&ji=0004&platGbCd=0"
      });
    }

    const apiUrl = new URL(`${SERVICE_BASE_URL}/getBrTitleInfo`);

    apiUrl.searchParams.set("serviceKey", apiKey);
    apiUrl.searchParams.set("sigunguCd", sigunguCd);
    apiUrl.searchParams.set("bjdongCd", bjdongCd);
    apiUrl.searchParams.set("platGbCd", platGbCd);
    apiUrl.searchParams.set("bun", bun);
    apiUrl.searchParams.set("ji", ji);
    apiUrl.searchParams.set("pageNo", pageNo);
    apiUrl.searchParams.set("numOfRows", numOfRows);
    apiUrl.searchParams.set("_type", "json");

    const response = await fetch(apiUrl.toString(), { signal: AbortSignal.timeout(10000) });
    const text = await response.text();

    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return res.status(502).json({
        ok: false,
        message: "건축물대장 공공데이터 API 오류: " +
          (text.match(/<returnReasonCode>\s*([\w-]+)\s*<\/returnReasonCode>/i)?.[1] ||
            text.match(/<resultCode>\s*([\w-]+)\s*<\/resultCode>/i)?.[1] ||
            "HTTP " + response.status) + " (인증키, 활용신청 및 API 상태 확인)",
        status: response.status
      });
    }

    const header = data?.response?.header;
    const body = data?.response?.body;
    const items = normalizeItems(data);
    const resultCode = String(header?.resultCode ?? "");
    if (!response.ok || !["00", "0"].includes(resultCode)) {
      return res.status(502).json({
        ok: false,
        resultCode,
        message: "건축물대장 공공데이터 API 오류: " +
          (resultCode || "HTTP " + response.status) +
          " (인증키, 활용신청 및 API 상태 확인)"
      });
    }
    if (!items.length) {
      return res.status(404).json({
        ok: false,
        message: "건축물대장 표제부 조회 결과 0건입니다. 법정동 및 지번을 확인해주세요.",
        request: { sigunguCd, bjdongCd, platGbCd, bun, ji }
      });
    }
    if (items.length !== 1 || Number(body?.totalCount || items.length) > 1) {
      return res.status(409).json({
        ok: false,
        message: "같은 지번에 여러 건축물대장이 있습니다. 해당 건물 동을 확인해주세요.",
        totalCount: body?.totalCount || items.length
      });
    }
    const firstItem = items[0];

    return res.status(200).json({
      ok: true,
      resultCode: header?.resultCode || "",
      resultMsg: header?.resultMsg || "",
      totalCount: body?.totalCount || items.length,
      request: {
        sigunguCd,
        bjdongCd,
        platGbCd,
        bun,
        ji
      },
      summary: makeSummary(firstItem),
      items
    });
  } catch (error) {
    const timedOut = error.name === "TimeoutError";
    return res.status(timedOut ? 504 : 502).json({
      ok: false,
      message: timedOut ? "건축물대장 공공데이터 서버 응답 시간이 초과됐습니다." : "건축물대장 공공데이터 서버에 연결하지 못했습니다."
    });
  }
}
