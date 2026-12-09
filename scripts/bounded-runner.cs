// Build with the installed .NET Framework csc.exe; no NuGet or shell child.
using System;
using System.IO;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Collections.Generic;
public static class BoundedRunner {
 [StructLayout(LayoutKind.Sequential)] struct Basic { public long UserTime,JobTime; public uint Flags; public UIntPtr Min,Max; public uint Processes; public UIntPtr Affinity; public uint Priority,Scheduling; }
 [StructLayout(LayoutKind.Sequential)] struct Io { public ulong A,B,C,D,E,F; }
 [StructLayout(LayoutKind.Sequential)] struct Extended { public Basic Basic; public Io Io; public UIntPtr ProcessMemory,JobMemory,PeakProcess,PeakJob; }
 [StructLayout(LayoutKind.Sequential)] struct Memory { public uint Length,Load; public ulong TotalPhys,AvailPhys,TotalPage,AvailPage,TotalVirtual,AvailVirtual,Extended; }
 [StructLayout(LayoutKind.Sequential)] struct Accounting { public long User,Kernel,PeriodUser,PeriodKernel; public uint Faults,TotalProcesses,ActiveProcesses,TerminatedProcesses; }
 [StructLayout(LayoutKind.Sequential)] struct ProcessMemory { public uint Size,Faults; public UIntPtr PeakWorkingSet,WorkingSet,PeakPagedPool,PagedPool,PeakNonPagedPool,NonPagedPool,Pagefile,PeakPagefile; }
 [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(uint access,bool inherit,int pid);
 [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
 [DllImport("psapi.dll",SetLastError=true)] static extern bool GetProcessMemoryInfo(IntPtr process,ref ProcessMemory counters,uint size);
 [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr a,string n);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr j,int t,ref Extended d,uint s);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr j,int t,out Extended d,uint s,IntPtr r);
 [DllImport("kernel32.dll",SetLastError=true,EntryPoint="QueryInformationJobObject")] static extern bool QueryAccounting(IntPtr j,int t,out Accounting d,uint s,IntPtr r);
 [DllImport("kernel32.dll",SetLastError=true,EntryPoint="QueryInformationJobObject")] static extern bool QueryRaw(IntPtr j,int t,IntPtr d,uint s,IntPtr r);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr j,IntPtr p);
 [DllImport("kernel32.dll")] static extern bool TerminateJobObject(IntPtr j,uint c);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
 [DllImport("kernel32.dll")] static extern bool GlobalMemoryStatusEx(ref Memory m);
 static double FreeMiB() { var m=new Memory();m.Length=(uint)Marshal.SizeOf(m);if(!GlobalMemoryStatusEx(ref m))throw new Exception("Memory query failed");return m.AvailPhys/1048576.0; }
 static double WorkingSet(IntPtr process) {
  var counters=new ProcessMemory();counters.Size=(uint)Marshal.SizeOf(counters);
  if(!GetProcessMemoryInfo(process,ref counters,counters.Size))throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
  if(counters.WorkingSet==UIntPtr.Zero)throw new Exception("Process working set unavailable");
  return counters.WorkingSet.ToUInt64()/1048576.0;
 }
 static double Cpu(IntPtr job) { Accounting a;if(!QueryAccounting(job,1,out a,(uint)Marshal.SizeOf(typeof(Accounting)),IntPtr.Zero))throw new Exception("CPU accounting failed");return (a.User+a.Kernel)/10000000.0; }
 static double[] Resident(IntPtr job) {
  IntPtr data=Marshal.AllocHGlobal(8192);double priv=0,rss=0;
  try {if(!QueryRaw(job,3,data,8192,IntPtr.Zero))throw new Exception("Process list query failed");int n=Marshal.ReadInt32(data,4);
   for(int i=0;i<n;i++){int pid=(int)Marshal.ReadIntPtr(data,8+i*IntPtr.Size);try{using(var p=Process.GetProcessById(pid)){priv+=p.PrivateMemorySize64;rss+=p.WorkingSet64;}}catch(ArgumentException){}catch(InvalidOperationException){}}
   return new double[]{priv/1048576,rss/1048576,n};
  }finally{Marshal.FreeHGlobal(data);}
 }
 // Windows CommandLineToArgvW quoting, including trailing backslashes.
 static string Quote(string s) { var b=new StringBuilder("\"");int slashes=0;foreach(char c in s){if(c=='\\'){slashes++;continue;}if(c=='\"')b.Append('\\',slashes*2+1);else b.Append('\\',slashes);b.Append(c);slashes=0;}b.Append('\\',slashes*2);return b.Append('"').ToString(); }
 public static int Main(string[] args) {
  if(args.Length==1&&args[0]=="memory-stream") {
   string line;var serializer=new JavaScriptSerializer();
   while((line=Console.ReadLine())!=null) {
    try {
     int pid=int.Parse(line);if(pid<=0)throw new ArgumentException("Invalid process id");
     // Query only this process, without the .NET Framework process-info scan.
     // A fresh limited-query handle is closed after every request; no PID cache.
     IntPtr target=OpenProcess(0x1000,false,pid);if(target==IntPtr.Zero)throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
     try {Console.WriteLine(serializer.Serialize(new {pid=pid,workingSetMiB=WorkingSet(target),samplerWorkingSetMiB=WorkingSet(GetCurrentProcess())}));}
     finally {CloseHandle(target);}
    }catch(Exception e){Console.WriteLine(serializer.Serialize(new {error=e.Message}));}
   }
   return 0;
  }
  if(args.Length==2&&args[0]=="memory") {
   try {using(var target=Process.GetProcessById(int.Parse(args[1]))) {
    Console.WriteLine(new JavaScriptSerializer().Serialize(new {pid=target.Id,workingSetMiB=target.WorkingSet64/1048576.0,privateMiB=target.PrivateMemorySize64/1048576.0}));return 0;
   }}catch(Exception e){Console.Error.WriteLine(e.Message);return 1;}
  }
  if(args.Length<5){Console.Error.WriteLine("bounded-runner.exe memoryMiB timeoutSeconds outputDir node.exe script.cjs [args...]");return 2;}
  int memory=int.Parse(args[0]),timeout=int.Parse(args[1]);
  if(memory<256||memory>6144||timeout<1)throw new Exception("Memory must be 256..6144 MiB; timeout positive");
  if(FreeMiB()<memory+4096)throw new Exception("Insufficient memory headroom");
  string output=Path.GetFullPath(args[2]);Directory.CreateDirectory(output);
  IntPtr job=CreateJobObject(IntPtr.Zero,null);if(job==IntPtr.Zero)throw new Exception("CreateJobObject failed");
  Process p=null;var result=new Dictionary<string,object>();result["memoryLimitMiB"]=memory;result["reserveMiB"]=4096;string reason="starting";int code=1;
  try {
   var limits=new Extended();limits.Basic.Flags=0x2200;limits.JobMemory=new UIntPtr((ulong)memory*1048576);uint size=(uint)Marshal.SizeOf(limits);
   if(!SetInformationJobObject(job,9,ref limits,size))throw new Exception("Set job limit failed");
   Extended actual;if(!QueryInformationJobObject(job,9,out actual,size,IntPtr.Zero)||actual.Basic.Flags!=0x2200||actual.JobMemory!=limits.JobMemory)throw new Exception("Job limit readback failed");
   result["verifiedLimitFlags"]=actual.Basic.Flags;
   string bootstrap="process.stdin.once('data',()=>{process.argv=[process.argv[0],...process.argv.slice(1)];require(require('node:path').resolve(process.argv[1]));});";
   var argv=new StringBuilder("-e "+Quote(bootstrap));for(int i=4;i<args.Length;i++)argv.Append(" ").Append(Quote(args[i]));
   var si=new ProcessStartInfo(args[3],argv.ToString());si.UseShellExecute=false;si.CreateNoWindow=true;si.RedirectStandardInput=true;si.RedirectStandardOutput=true;si.RedirectStandardError=true;si.EnvironmentVariables["TEXYON_BOUNDED_JOB"]="1";
   p=Process.Start(si);var stdout=p.StandardOutput.ReadToEndAsync();var stderr=p.StandardError.ReadToEndAsync();
   if(!AssignProcessToJobObject(job,p.Handle))throw new Exception("Assign job failed");
   var watch=Stopwatch.StartNew();p.StandardInput.WriteLine("go");p.StandardInput.Close();reason="completed";
   double peakRss=0,peakPrivate=0;
   using(var samples=new StreamWriter(Path.Combine(output,"resources.csv"))) {
    samples.WriteLine("epochMs,elapsedSeconds,cpuSeconds,privateMiB,workingSetMiB,activeProcesses");
    do {var mem=Resident(job);peakRss=Math.Max(peakRss,mem[1]);peakPrivate=Math.Max(peakPrivate,mem[0]);
     double epoch=(DateTime.UtcNow-new DateTime(1970,1,1)).TotalMilliseconds;
     samples.WriteLine(string.Format(System.Globalization.CultureInfo.InvariantCulture,"{0:F1},{1:F3},{2:F4},{3:F3},{4:F3},{5}",epoch,watch.Elapsed.TotalSeconds,Cpu(job),mem[0],mem[1],mem[2]));samples.Flush();
     if(FreeMiB()<4096){reason="low-system-memory";break;}if(watch.Elapsed.TotalSeconds>timeout){reason="timeout";break;}
    }while(!p.WaitForExit(250));
   }
   if(!p.HasExited)TerminateJobObject(job,124);p.WaitForExit();code=p.ExitCode;
   result["exitCode"]=code;result["elapsedSeconds"]=watch.Elapsed.TotalSeconds;
   result["cpuSeconds"]=Cpu(job);result["sampledPeakWorkingSetMiB"]=peakRss;result["sampledPeakPrivateMiB"]=peakPrivate;result["logicalProcessors"]=Environment.ProcessorCount;
   if(QueryInformationJobObject(job,9,out actual,size,IntPtr.Zero))result["peakJobMiB"]=actual.PeakJob.ToUInt64()/1048576.0;
   TerminateJobObject(job,124);File.WriteAllText(Path.Combine(output,"stdout.log"),stdout.Result);File.WriteAllText(Path.Combine(output,"stderr.log"),stderr.Result);
  }catch(Exception e){reason="runner-error";result["error"]=e.ToString();Console.Error.WriteLine(e);}
  finally {CloseHandle(job);if(p!=null){if(!p.HasExited)p.Kill();p.Dispose();}result["reason"]=reason;string json=new JavaScriptSerializer().Serialize(result);File.WriteAllText(Path.Combine(output,"result.json"),json);Console.WriteLine(json);}
  return reason=="completed"?code:1;
 }
}
