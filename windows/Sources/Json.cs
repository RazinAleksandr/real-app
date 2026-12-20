// JSON with what .NET Framework has (JavaScriptSerializer): objects come back as dictionaries, so messages from the
// page and answers from the server are read field by field, and a field of the wrong type reads as missing.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Web.Script.Serialization;

namespace Real
{
    static class Json
    {
        static JavaScriptSerializer Serializer() => new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 64 };

        /// The object in `text`, or null when it is not a JSON object.
        public static Dictionary<string, object> ParseObject(string text)
        {
            if (string.IsNullOrEmpty(text)) return null;
            try { return Serializer().DeserializeObject(text) as Dictionary<string, object>; }
            catch { return null; }
        }

        /// The value in `text` (object, array, string, number…), or null.
        public static object Parse(string text)
        {
            if (string.IsNullOrEmpty(text)) return null;
            try { return Serializer().DeserializeObject(text); }
            catch { return null; }
        }

        public static string Stringify(object value) => Serializer().Serialize(value);

        public static string Str(this IDictionary<string, object> o, string key) =>
            o != null && o.TryGetValue(key, out var v) ? v as string : null;

        public static bool Bool(this IDictionary<string, object> o, string key) =>
            o != null && o.TryGetValue(key, out var v) && v is bool b && b;

        public static double? Num(this IDictionary<string, object> o, string key)
        {
            if (o == null || !o.TryGetValue(key, out var v) || v == null) return null;
            switch (v)
            {
                case int i: return i;
                case long l: return l;
                case decimal d: return (double)d;
                case double f: return f;
                default: return null;
            }
        }

        public static Dictionary<string, object> Obj(this IDictionary<string, object> o, string key) =>
            o != null && o.TryGetValue(key, out var v) ? v as Dictionary<string, object> : null;

        public static IEnumerable<Dictionary<string, object>> Objects(this IDictionary<string, object> o, string key)
        {
            if (o == null || !o.TryGetValue(key, out var v) || !(v is IEnumerable list) || v is string) yield break;
            foreach (var item in list)
                if (item is Dictionary<string, object> d) yield return d;
        }

        public static string Invariant(double value) => value.ToString("0.###", CultureInfo.InvariantCulture);
    }
}
